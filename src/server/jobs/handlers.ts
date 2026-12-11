import type { PoolClient } from "pg";
import type { HandlerMap, Job } from "../queue";
import { label, type LeaveType } from "../../lib/pto";

export const ACCRUAL_HOURS: Record<LeaveType, number> = { VACATION: 10, SICK: 4 };

interface RequestRow {
  id: number;
  employee_id: number;
  employee_name: string;
  manager_id: number | null;
  leave_type: LeaveType;
  start_date: string;
  end_date: string;
  hours: number;
  status: string;
  decision_note: string | null;
  decider_name: string | null;
}

async function loadRequest(client: PoolClient, requestId: number): Promise<RequestRow> {
  const { rows } = await client.query<RequestRow>(
    `SELECT r.*, e.name AS employee_name, e.manager_id, d.name AS decider_name
       FROM time_off_requests r
       JOIN employees e ON e.id = r.employee_id
       LEFT JOIN employees d ON d.id = r.decided_by
      WHERE r.id = $1`,
    [requestId],
  );
  if (!rows[0]) throw new Error(`Request ${requestId} not found`);
  return rows[0];
}

/** Idempotent: the unique (job_id, employee_id) index makes a retried job a no-op. */
async function notify(client: PoolClient, job: Job, employeeId: number, title: string, body: string) {
  await client.query(
    `INSERT INTO notifications (employee_id, title, body, job_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (job_id, employee_id) DO NOTHING`,
    [employeeId, title, body, job.id],
  );
}

const span = (r: RequestRow) => (r.start_date === r.end_date ? r.start_date : `${r.start_date} to ${r.end_date}`);

export const handlers: HandlerMap = {
  async "notify.request_submitted"(client, { requestId }: { requestId: number }, job) {
    const r = await loadRequest(client, requestId);
    if (!r.manager_id) return; // nobody to approve: e.g. the company owner
    await notify(client, job, r.manager_id, "New time-off request to review", `${r.employee_name} asked for ${r.hours}h of ${label(r.leave_type)} (${span(r)}).`);
  },

  async "notify.request_decided"(client, { requestId }: { requestId: number }, job) {
    const r = await loadRequest(client, requestId);
    const verb = r.status === "APPROVED" ? "approved" : "declined";
    const note = r.decision_note ? ` Note: "${r.decision_note}"` : "";
    await notify(client, job, r.employee_id, `Time off ${verb}`, `${r.decider_name ?? "Your manager"} ${verb} your ${label(r.leave_type)} for ${span(r)}.${note}`);
  },

  async "notify.request_cancelled"(client, { requestId }: { requestId: number }, job) {
    const r = await loadRequest(client, requestId);
    if (!r.manager_id) return;
    await notify(client, job, r.manager_id, "Time-off request withdrawn", `${r.employee_name} withdrew their ${label(r.leave_type)} for ${span(r)}.`);
  },

  /**
   * Monthly accrual for everyone. Safe to run any number of times for the same period:
   * the partial unique index on (employee, type, period) turns repeats into no-ops,
   * and only people who were actually credited get a notification.
   */
  async "accrual.monthly"(client, { period }: { period: string }, job) {
    if (!/^\d{4}-\d{2}$/.test(period ?? "")) throw new Error(`Invalid period "${period}", expected YYYY-MM`);
    const credited = new Map<number, string[]>();
    for (const [type, hours] of Object.entries(ACCRUAL_HOURS) as [LeaveType, number][]) {
      const { rows } = await client.query<{ employee_id: number }>(
        `INSERT INTO pto_ledger (employee_id, leave_type, hours, kind, period, memo)
         SELECT id, $1::leave_type, $2::numeric, 'ACCRUAL', $3::text, 'Monthly accrual ' || $3::text FROM employees
         ON CONFLICT (employee_id, leave_type, period) WHERE kind = 'ACCRUAL' DO NOTHING
         RETURNING employee_id`,
        [type, hours, period],
      );
      for (const { employee_id } of rows) {
        credited.set(employee_id, [...(credited.get(employee_id) ?? []), `${hours}h ${label(type)}`]);
      }
    }
    for (const [employeeId, parts] of credited) {
      await notify(client, job, employeeId, `Balance updated for ${period}`, `You earned ${parts.join(" and ")}.`);
    }
  },
};
