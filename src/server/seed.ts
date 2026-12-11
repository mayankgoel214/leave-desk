import type { Pool } from "pg";
import { withTx } from "./db";
import { addDays, parseISODate, todayISO } from "../lib/pto";

const HOLIDAYS: [string, string][] = [
  ["2026-11-26", "Thanksgiving"],
  ["2026-11-27", "Day after Thanksgiving"],
  ["2026-12-24", "Christmas Eve"],
  ["2026-12-25", "Christmas Day"],
  ["2027-01-01", "New Year's Day"],
  ["2027-01-18", "Martin Luther King Jr. Day"],
  ["2027-05-31", "Memorial Day"],
  ["2027-07-05", "Independence Day (observed)"],
  ["2027-09-06", "Labor Day"],
];

/** The first Monday strictly after the given date. */
function nextMonday(from: string): string {
  const dow = parseISODate(from)!.getUTCDay();
  return addDays(from, ((8 - dow) % 7) || 7);
}

/**
 * Reset the demo company: a small business with an owner, a manager and two reports.
 * Dates are relative to today so the demo always looks current.
 */
export async function seed(db: Pool, today = todayISO()): Promise<void> {
  await withTx(db, async (tx) => {
    await tx.query("TRUNCATE notifications, jobs, pto_ledger, time_off_requests, holidays, employees RESTART IDENTITY CASCADE");

    await tx.query(
      `INSERT INTO employees (name, email, title, manager_id) VALUES
        ('Alex Morgan',  'alex@brightside.example',  'Founder & CEO',        NULL),
        ('Priya Shah',   'priya@brightside.example', 'Engineering Manager',  1),
        ('Jordan Lee',   'jordan@brightside.example','Software Engineer',    2),
        ('Sam Rivera',   'sam@brightside.example',   'Product Designer',     2)`,
    );

    for (const [day, name] of HOLIDAYS) {
      await tx.query("INSERT INTO holidays (day, name) VALUES ($1, $2)", [day, name]);
    }

    // Opening balances for everyone.
    await tx.query(
      `INSERT INTO pto_ledger (employee_id, leave_type, hours, kind, memo)
       SELECT id, 'VACATION'::leave_type, 80, 'OPENING', 'Opening balance' FROM employees
       UNION ALL
       SELECT id, 'SICK'::leave_type, 40, 'OPENING', 'Opening balance' FROM employees`,
    );

    // Jordan took two days off last month (approved, already debited).
    const pastStart = nextMonday(addDays(today, -35));
    const pastEnd = addDays(pastStart, 1);
    await tx.query(
      `INSERT INTO time_off_requests (employee_id, leave_type, start_date, end_date, hours, reason, status, decided_by, decided_at)
       VALUES (3, 'VACATION', $1, $2, 16, 'Family visit', 'APPROVED', 2, now() - interval '40 days')`,
      [pastStart, pastEnd],
    );
    await tx.query(
      `INSERT INTO pto_ledger (employee_id, leave_type, hours, kind, request_id, memo)
       VALUES (3, 'VACATION', -16, 'USAGE', 1, 'Time off ' || $1 || ' to ' || $2)`,
      [pastStart, pastEnd],
    );

    // Sam has a request waiting on Priya: Monday to Wednesday next week.
    const samStart = nextMonday(today);
    await tx.query(
      `INSERT INTO time_off_requests (employee_id, leave_type, start_date, end_date, hours, reason)
       VALUES (4, 'VACATION', $1, $2, 24, 'Trip to see family')`,
      [samStart, addDays(samStart, 2)],
    );
    await tx.query(
      `INSERT INTO notifications (employee_id, title, body)
       VALUES (2, 'New time-off request to review', 'Sam Rivera asked for 24h of vacation (' || $1 || ' to ' || $2 || ').')`,
      [samStart, addDays(samStart, 2)],
    );
  });
}
