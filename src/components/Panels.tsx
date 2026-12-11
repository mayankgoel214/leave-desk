"use client";

import { useState, type ReactNode } from "react";
import type { Balance, Job, Notification, TimeOffRequest } from "@/lib/types";

const STATUS: Record<string, { label: string; color: string }> = {
  PENDING: { label: "Pending approval", color: "text-[#9a5b00]" },
  APPROVED: { label: "Approved", color: "text-[#1c7a3e]" },
  DENIED: { label: "Declined", color: "text-[#b3261e]" },
  CANCELLED: { label: "Withdrawn", color: "text-muted" },
  queued: { label: "Queued", color: "text-[#9a5b00]" },
  done: { label: "Completed", color: "text-[#1c7a3e]" },
  failed: { label: "Failed", color: "text-[#b3261e]" },
};

const PLAN: Record<string, string> = { VACATION: "Vacation", SICK: "Sick Leave" };

export function Status({ status }: { status: string }) {
  const s = STATUS[status] ?? { label: status, color: "text-muted" };
  return <span className={`status ${s.color}`}>{s.label}</span>;
}

export function Panel({ title, count, aside, children }: { title: string; count?: number; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className="panel">
      <div className="panel-head">
        <h2 className="panel-title">
          {title}
          {count ? <span className="ml-2 rounded-sm bg-accent px-1.5 py-0.5 text-[11px] text-white">{count}</span> : null}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const hrs = (n: number) => n.toFixed(2);

export function formatDate(d: string) {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "2-digit", day: "2-digit", year: "numeric", timeZone: "UTC" });
}

export function formatRange(start: string, end: string) {
  return start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
}

export function BalanceTable({ balances, hoursPerDay }: { balances: Balance[]; hoursPerDay: number }) {
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Plan</th>
          <th className="num">Balance (hrs)</th>
          <th className="num">Pending approval (hrs)</th>
          <th className="num">Available (hrs)</th>
          <th className="num">Available (days)</th>
        </tr>
      </thead>
      <tbody>
        {balances.map((b) => (
          <tr key={b.leaveType}>
            <td className="font-bold">{PLAN[b.leaveType]}</td>
            <td className="num">{hrs(b.booked)}</td>
            <td className="num">{hrs(b.pending)}</td>
            <td className="num font-bold">{hrs(b.available)}</td>
            <td className="num">{(b.available / hoursPerDay).toFixed(1)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function MyRequests({ requests, today, onCancel }: { requests: TimeOffRequest[]; today: string; onCancel: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!requests.length) return <p className="empty">No time off requests on file.</p>;
  return (
    <table className="data">
      <thead>
        <tr>
          <th>Dates</th>
          <th>Plan</th>
          <th className="num">Hours</th>
          <th>Status</th>
          <th>Reviewed by</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {requests.map((r) => {
          const cancellable = r.status === "PENDING" || (r.status === "APPROVED" && r.startDate > today);
          return (
            <tr key={r.id}>
              <td className="whitespace-nowrap">{formatRange(r.startDate, r.endDate)}</td>
              <td>{PLAN[r.leaveType]}</td>
              <td className="num">{hrs(r.hours)}</td>
              <td>
                <Status status={r.status} />
              </td>
              <td>
                {r.decidedBy?.name ?? "—"}
                {r.decisionNote ? <span className="block text-xs text-muted">{r.decisionNote}</span> : null}
              </td>
              <td className="text-right">
                {cancellable && (
                  <button
                    className="btn-link"
                    disabled={busy === r.id}
                    onClick={async () => {
                      setBusy(r.id);
                      await onCancel(r.id).finally(() => setBusy(null));
                    }}
                  >
                    Withdraw
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

export function ApprovalQueue({ requests, onDecide }: { requests: TimeOffRequest[]; onDecide: (id: string, approve: boolean, note: string) => Promise<void> }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (!requests.length) return <p className="empty">No requests are awaiting your approval.</p>;

  async function decide(id: string, approve: boolean) {
    setBusy(id);
    try {
      await onDecide(id, approve, notes[id] ?? "");
    } finally {
      setBusy(null);
    }
  }

  return (
    <table className="data">
      <thead>
        <tr>
          <th>Employee</th>
          <th>Dates</th>
          <th>Plan</th>
          <th className="num">Hours</th>
          <th>Comment to employee</th>
          <th aria-label="Actions" />
        </tr>
      </thead>
      <tbody>
        {requests.map((r) => (
          <tr key={r.id}>
            <td className="whitespace-nowrap">
              <span className="font-bold">{r.employee.name}</span>
              {r.reason ? <span className="block text-xs text-muted">{r.reason}</span> : null}
            </td>
            <td className="whitespace-nowrap">{formatRange(r.startDate, r.endDate)}</td>
            <td>{PLAN[r.leaveType]}</td>
            <td className="num">{hrs(r.hours)}</td>
            <td>
              <input
                aria-label={`Comment to ${r.employee.name}`}
                className="input mt-0 min-w-36"
                placeholder="Optional"
                value={notes[r.id] ?? ""}
                onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
              />
            </td>
            <td className="whitespace-nowrap text-right">
              <button className="btn-primary mr-2" disabled={busy === r.id} onClick={() => decide(r.id, true)}>
                Approve
              </button>
              <button className="btn-secondary" disabled={busy === r.id} onClick={() => decide(r.id, false)}>
                Decline
              </button>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { month: "2-digit", day: "2-digit", hour: "numeric", minute: "2-digit" });

export function Inbox({ notifications }: { notifications: Notification[] }) {
  if (!notifications.length) return <p className="empty">You have no notifications.</p>;
  return (
    <ul>
      {notifications.map((n) => (
        <li key={n.id} className="border-b border-[#e8ebef] px-4 py-2.5 last:border-b-0">
          <p className="text-[13px] font-bold text-ink">{n.title}</p>
          <p className="text-[13px] text-ink">{n.body}</p>
          <p className="mt-0.5 text-[11px] text-muted">{stamp(n.createdAt)}</p>
        </li>
      ))}
    </ul>
  );
}

export function JobsPanel({ jobs }: { jobs: Job[] }) {
  if (!jobs.length) return <p className="empty">No background jobs yet. Submitting or approving a request queues one.</p>;
  return (
    <table className="data">
      <thead>
        <tr>
          <th>ID</th>
          <th>Job</th>
          <th>Status</th>
          <th className="num">Attempts</th>
        </tr>
      </thead>
      <tbody>
        {jobs.map((j) => (
          <tr key={j.id} title={j.lastError ?? undefined}>
            <td className="text-muted">{j.id}</td>
            <td className="font-mono text-xs">{j.type}</td>
            <td>
              <Status status={j.status} />
            </td>
            <td className="num">{j.attempts}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
