/**
 * Pure time-off rules, shared by the browser (live preview while typing)
 * and the API (the authoritative check). One implementation means the
 * preview can never disagree with what the server will accept.
 */

export type LeaveType = "VACATION" | "SICK";

export const MAX_BUSINESS_DAYS_PER_REQUEST = 20;

/** Parse "YYYY-MM-DD" as a calendar date (UTC midnight) so time zones never shift the day. */
export function parseISODate(value: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const d = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value ? null : d;
}

export function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = parseISODate(iso);
  if (!d) throw new Error(`Invalid date: ${iso}`);
  d.setUTCDate(d.getUTCDate() + days);
  return toISODate(d);
}

/** Today's calendar date in a given time zone, as "YYYY-MM-DD". */
export function todayISO(timeZone = "America/New_York", now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

/** Working days (Mon to Fri, not a company holiday) between two dates, inclusive. */
export function businessDays(start: string, end: string, holidays: ReadonlySet<string> = new Set()): string[] {
  const s = parseISODate(start);
  const e = parseISODate(end);
  if (!s || !e || e < s) return [];
  const days: string[] = [];
  for (const d = new Date(s); d <= e; d.setUTCDate(d.getUTCDate() + 1)) {
    const dow = d.getUTCDay();
    const iso = toISODate(d);
    if (dow !== 0 && dow !== 6 && !holidays.has(iso)) days.push(iso);
  }
  return days;
}

export interface RequestDraft {
  leaveType: LeaveType;
  startDate: string;
  endDate: string;
}

export interface RequestContext {
  today: string;
  holidays: ReadonlySet<string>;
  hoursPerDay: number;
  /** Hours the employee can still use for this leave type (booked balance minus pending requests). */
  available: number;
}

export interface RequestEvaluation {
  days: string[];
  hours: number;
  remainingAfter: number;
  errors: string[];
}

/** Evaluate a draft request: how many hours it costs and every rule it breaks. */
export function evaluateRequest(draft: RequestDraft, ctx: RequestContext): RequestEvaluation {
  const errors: string[] = [];
  const start = parseISODate(draft.startDate);
  const end = parseISODate(draft.endDate);

  if (!start) errors.push("Start date is required.");
  if (!end) errors.push("End date is required.");
  if (start && end && end < start) errors.push("End date must be on or after the start date.");
  if (start && draft.startDate < ctx.today) errors.push("Time off can't start in the past.");

  const days = start && end && end >= start ? businessDays(draft.startDate, draft.endDate, ctx.holidays) : [];
  const hours = round2(days.length * ctx.hoursPerDay);

  if (start && end && end >= start && days.length === 0) {
    errors.push("Those dates are all weekends or company holidays, so no time off is needed.");
  }
  if (days.length > MAX_BUSINESS_DAYS_PER_REQUEST) {
    errors.push(`A single request can cover at most ${MAX_BUSINESS_DAYS_PER_REQUEST} business days.`);
  }
  if (hours > 0 && hours > ctx.available) {
    errors.push(`This needs ${hours}h but only ${round2(ctx.available)}h of ${label(draft.leaveType)} is available.`);
  }

  return { days, hours, remainingAfter: round2(ctx.available - hours), errors };
}

export function label(type: LeaveType): string {
  return type === "VACATION" ? "vacation" : "sick leave";
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
