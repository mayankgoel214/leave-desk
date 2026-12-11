import type { Pool } from "pg";
import { z } from "zod";
import { withTx, type Queryable } from "./db";
import { enqueue } from "./queue";
import { appError, isPgError, PG_EXCLUSION_VIOLATION } from "./errors";
import { evaluateRequest, todayISO, type LeaveType } from "../lib/pto";

export interface EmployeeRow {
  id: number;
  name: string;
  email: string;
  title: string | null;
  manager_id: number | null;
  hours_per_day: number;
}

export interface RequestRow {
  id: number;
  employee_id: number;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  hours: number;
  reason: string | null;
  status: "PENDING" | "APPROVED" | "DENIED" | "CANCELLED";
  decided_by: number | null;
  decided_at: Date | null;
  decision_note: string | null;
  created_at: Date;
}

export interface Balance {
  leaveType: LeaveType;
  booked: number;
  pending: number;
  available: number;
}

export async function getHolidaySet(db: Queryable): Promise<Set<string>> {
  const { rows } = await db.query<{ day: string }>("SELECT day FROM holidays");
  return new Set(rows.map((r) => r.day));
}

/** booked = sum of ledger lines; pending = hours in requests awaiting a decision; available = booked - pending. */
export async function getBalances(db: Queryable, employeeId: number): Promise<Balance[]> {
  const { rows } = await db.query<{ leave_type: LeaveType; booked: number; pending: number }>(
    `SELECT t.leave_type,
            COALESCE((SELECT SUM(hours) FROM pto_ledger l WHERE l.employee_id = $1 AND l.leave_type = t.leave_type), 0)::float AS booked,
            COALESCE((SELECT SUM(hours) FROM time_off_requests r WHERE r.employee_id = $1 AND r.leave_type = t.leave_type AND r.status = 'PENDING'), 0)::float AS pending
       FROM unnest(enum_range(NULL::leave_type)) AS t(leave_type)
      ORDER BY t.leave_type`,
    [employeeId],
  );
  return rows.map((r) => ({ leaveType: r.leave_type, booked: r.booked, pending: r.pending, available: r.booked - r.pending }));
}

const SubmitInput = z.object({
  leaveType: z.enum(["VACATION", "SICK"]),
  startDate: z.string(),
  endDate: z.string(),
  reason: z.string().trim().max(500).optional().nullable(),
});
export type SubmitInput = z.infer<typeof SubmitInput>;

export async function submitTimeOff(db: Pool, viewer: EmployeeRow, raw: SubmitInput, today = todayISO()): Promise<RequestRow> {
  const input = SubmitInput.parse(raw);
  try {
    return await withTx(db, async (tx) => {
      // Lock this employee's row so two simultaneous submissions can't both
      // pass the balance check and overdraw the balance.
      await tx.query("SELECT id FROM employees WHERE id = $1 FOR UPDATE", [viewer.id]);

      const [holidays, balances] = await Promise.all([getHolidaySet(tx), getBalances(tx, viewer.id)]);
      const available = balances.find((b) => b.leaveType === input.leaveType)?.available ?? 0;
      const evaluation = evaluateRequest(input, { today, holidays, hoursPerDay: viewer.hours_per_day, available });
      if (evaluation.errors.length) throw appError("BAD_USER_INPUT", evaluation.errors[0], { errors: evaluation.errors });

      const { rows } = await tx.query<RequestRow>(
        `INSERT INTO time_off_requests (employee_id, leave_type, start_date, end_date, hours, reason)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [viewer.id, input.leaveType, input.startDate, input.endDate, evaluation.hours, input.reason || null],
      );
      await enqueue(tx, "notify.request_submitted", { requestId: rows[0].id });
      return rows[0];
    });
  } catch (err) {
    if (isPgError(err, PG_EXCLUSION_VIOLATION)) {
      throw appError("CONFLICT", "You already have a pending or approved request that overlaps these dates.");
    }
    throw err;
  }
}

export async function decideTimeOff(db: Pool, viewer: EmployeeRow, requestId: number, approve: boolean, note?: string | null): Promise<RequestRow> {
  return withTx(db, async (tx) => {
    const { rows } = await tx.query<RequestRow & { manager_id: number | null }>(
      `SELECT r.*, e.manager_id FROM time_off_requests r
         JOIN employees e ON e.id = r.employee_id
        WHERE r.id = $1
        FOR UPDATE OF r`,
      [requestId],
    );
    const req = rows[0];
    if (!req) throw appError("NOT_FOUND", "That request doesn't exist.");
    if (req.manager_id !== viewer.id) throw appError("FORBIDDEN", "Only the employee's manager can decide this request.");
    if (req.status !== "PENDING") throw appError("CONFLICT", `This request was already ${req.status.toLowerCase()}.`);

    const status = approve ? "APPROVED" : "DENIED";
    const updated = await tx.query<RequestRow>(
      `UPDATE time_off_requests
          SET status = $2, decided_by = $3, decided_at = now(), decision_note = $4, updated_at = now()
        WHERE id = $1 RETURNING *`,
      [requestId, status, viewer.id, note?.trim() || null],
    );
    if (approve) {
      await tx.query(
        `INSERT INTO pto_ledger (employee_id, leave_type, hours, kind, request_id, memo)
         VALUES ($1, $2, $3, 'USAGE', $4, $5)`,
        [req.employee_id, req.leave_type, -req.hours, req.id, `Time off ${req.start_date} to ${req.end_date}`],
      );
    }
    await enqueue(tx, "notify.request_decided", { requestId });
    return updated.rows[0];
  });
}

export async function cancelTimeOff(db: Pool, viewer: EmployeeRow, requestId: number, today = todayISO()): Promise<RequestRow> {
  return withTx(db, async (tx) => {
    const { rows } = await tx.query<RequestRow>("SELECT * FROM time_off_requests WHERE id = $1 FOR UPDATE", [requestId]);
    const req = rows[0];
    if (!req) throw appError("NOT_FOUND", "That request doesn't exist.");
    if (req.employee_id !== viewer.id) throw appError("FORBIDDEN", "You can only withdraw your own requests.");
    const cancellable = req.status === "PENDING" || (req.status === "APPROVED" && req.start_date > today);
    if (!cancellable) throw appError("CONFLICT", "Only pending requests, or approved ones that haven't started, can be withdrawn.");

    const updated = await tx.query<RequestRow>(
      "UPDATE time_off_requests SET status = 'CANCELLED', updated_at = now() WHERE id = $1 RETURNING *",
      [requestId],
    );
    if (req.status === "APPROVED") {
      // Never edit or delete the original debit: post an offsetting credit instead.
      await tx.query(
        `INSERT INTO pto_ledger (employee_id, leave_type, hours, kind, request_id, memo)
         VALUES ($1, $2, $3, 'REVERSAL', $4, 'Withdrawn after approval')`,
        [req.employee_id, req.leave_type, req.hours, req.id],
      );
    }
    await enqueue(tx, "notify.request_cancelled", { requestId });
    return updated.rows[0];
  });
}
