import type { Context } from "./context";
import { appError } from "../errors";
import { enqueue, type Job } from "../queue";
import { seed } from "../seed";
import { cancelTimeOff, decideTimeOff, getBalances, submitTimeOff, type EmployeeRow, type RequestRow, type SubmitInput } from "../timeOff";

function requireViewer(ctx: Context): EmployeeRow {
  if (!ctx.viewer) throw appError("UNAUTHENTICATED", "Pick who you are first.");
  return ctx.viewer;
}

const iso = (d: Date | string | null) => (d == null ? null : d instanceof Date ? d.toISOString() : d);

export const resolvers = {
  Query: {
    me: (_: unknown, __: unknown, ctx: Context) => ctx.viewer,

    employees: async (_: unknown, __: unknown, ctx: Context) =>
      (await ctx.db.query<EmployeeRow>("SELECT * FROM employees ORDER BY id")).rows,

    holidays: async (_: unknown, __: unknown, ctx: Context) =>
      (await ctx.db.query<{ day: string; name: string }>("SELECT day, name FROM holidays ORDER BY day")).rows.map((h) => ({ date: h.day, name: h.name })),

    myRequests: async (_: unknown, __: unknown, ctx: Context) => {
      const viewer = requireViewer(ctx);
      return (await ctx.db.query<RequestRow>("SELECT * FROM time_off_requests WHERE employee_id = $1 ORDER BY start_date DESC", [viewer.id])).rows;
    },

    myLedger: async (_: unknown, __: unknown, ctx: Context) => {
      const viewer = requireViewer(ctx);
      return (await ctx.db.query("SELECT * FROM pto_ledger WHERE employee_id = $1 ORDER BY id DESC LIMIT 20", [viewer.id])).rows;
    },

    pendingApprovals: async (_: unknown, __: unknown, ctx: Context) => {
      const viewer = requireViewer(ctx);
      const { rows } = await ctx.db.query<RequestRow>(
        `SELECT r.* FROM time_off_requests r JOIN employees e ON e.id = r.employee_id
          WHERE e.manager_id = $1 AND r.status = 'PENDING' ORDER BY r.start_date`,
        [viewer.id],
      );
      return rows;
    },

    notifications: async (_: unknown, __: unknown, ctx: Context) => {
      const viewer = requireViewer(ctx);
      return (await ctx.db.query("SELECT * FROM notifications WHERE employee_id = $1 ORDER BY created_at DESC, id DESC LIMIT 15", [viewer.id])).rows;
    },

    recentJobs: async (_: unknown, { limit }: { limit: number }, ctx: Context) =>
      (await ctx.db.query<Job>("SELECT * FROM jobs ORDER BY id DESC LIMIT $1", [Math.min(Math.max(limit, 1), 50)])).rows,
  },

  Mutation: {
    submitTimeOff: (_: unknown, { input }: { input: SubmitInput }, ctx: Context) => submitTimeOff(ctx.db, requireViewer(ctx), input),

    decideTimeOff: (_: unknown, a: { id: string; approve: boolean; note?: string }, ctx: Context) =>
      decideTimeOff(ctx.db, requireViewer(ctx), Number(a.id), a.approve, a.note),

    cancelTimeOff: (_: unknown, { id }: { id: string }, ctx: Context) => cancelTimeOff(ctx.db, requireViewer(ctx), Number(id)),

    runMonthlyAccrual: async (_: unknown, { period }: { period: string }, ctx: Context) => {
      const viewer = requireViewer(ctx);
      if (viewer.manager_id !== null) throw appError("FORBIDDEN", "Only the account owner can run payroll accruals.");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(period)) throw appError("BAD_USER_INPUT", "Period must look like 2026-12.");
      return enqueue(ctx.db, "accrual.monthly", { period });
    },

    resetDemo: async (_: unknown, __: unknown, ctx: Context) => {
      await seed(ctx.db);
      return true;
    },
  },

  Employee: {
    hoursPerDay: (e: EmployeeRow) => e.hours_per_day,
    manager: (e: EmployeeRow, _: unknown, ctx: Context) => (e.manager_id ? ctx.loaders.employee.load(e.manager_id) : null),
    directReports: async (e: EmployeeRow, _: unknown, ctx: Context) =>
      (await ctx.db.query<EmployeeRow>("SELECT * FROM employees WHERE manager_id = $1 ORDER BY id", [e.id])).rows,
    balances: (e: EmployeeRow, _: unknown, ctx: Context) => getBalances(ctx.db, e.id),
  },

  TimeOffRequest: {
    employee: (r: RequestRow, _: unknown, ctx: Context) => ctx.loaders.employee.load(r.employee_id),
    leaveType: (r: RequestRow) => r.leave_type,
    startDate: (r: RequestRow) => r.start_date,
    endDate: (r: RequestRow) => r.end_date,
    decidedBy: (r: RequestRow, _: unknown, ctx: Context) => (r.decided_by ? ctx.loaders.employee.load(r.decided_by) : null),
    decisionNote: (r: RequestRow) => r.decision_note,
    createdAt: (r: RequestRow) => iso(r.created_at),
  },

  LedgerEntry: {
    leaveType: (l: { leave_type: string }) => l.leave_type,
    createdAt: (l: { created_at: Date }) => iso(l.created_at),
  },

  Notification: {
    createdAt: (n: { created_at: Date }) => iso(n.created_at),
  },

  Job: {
    lastError: (j: Job) => j.last_error,
    createdAt: (j: Job) => iso(j.created_at),
    finishedAt: (j: Job) => iso(j.finished_at),
  },
};
