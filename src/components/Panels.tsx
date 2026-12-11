"use client";

import { useState } from "react";
import { label } from "@/lib/pto";
import type { Balance, Job, Notification, TimeOffRequest } from "@/lib/types";

const STATUS_STYLE: Record<string, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  APPROVED: "bg-emerald-100 text-emerald-800",
  DENIED: "bg-rose-100 text-rose-800",
  CANCELLED: "bg-slate-100 text-slate-600",
  queued: "bg-amber-100 text-amber-800",
  done: "bg-emerald-100 text-emerald-800",
  failed: "bg-rose-100 text-rose-800",
};

export function StatusPill({ status }: { status: string }) {
  return <span className={`pill ${STATUS_STYLE[status] ?? ""}`}>{status.toLowerCase()}</span>;
}

export function formatRange(start: string, end: string) {
  const fmt = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", weekday: "short", timeZone: "UTC" });
  return start === end ? fmt(start) : `${fmt(start)} – ${fmt(end)}`;
}

export function BalanceCards({ balances, hoursPerDay }: { balances: Balance[]; hoursPerDay: number }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      {balances.map((b) => (
        <div key={b.leaveType} className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-slate-500">{label(b.leaveType)}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900">
            {b.available}h <span className="text-sm font-normal text-slate-500">available</span>
          </p>
          <p className="text-xs text-slate-500">
            ≈ {Math.floor(b.available / hoursPerDay)} days{b.pending > 0 ? ` · ${b.pending}h pending approval` : ""}
          </p>
        </div>
      ))}
    </div>
  );
}

export function MyRequests({ requests, today, onCancel }: { requests: TimeOffRequest[]; today: string; onCancel: (id: string) => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  if (!requests.length) return <p className="empty">No requests yet.</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {requests.map((r) => {
        const cancellable = r.status === "PENDING" || (r.status === "APPROVED" && r.startDate > today);
        return (
          <li key={r.id} className="flex items-start justify-between gap-3 py-3">
            <div>
              <p className="text-sm font-medium text-slate-900">
                {formatRange(r.startDate, r.endDate)} <span className="font-normal text-slate-500">· {r.hours}h {label(r.leaveType)}</span>
              </p>
              {r.decidedBy && (
                <p className="text-xs text-slate-500">
                  {r.status === "APPROVED" ? "Approved" : "Declined"} by {r.decidedBy.name}
                  {r.decisionNote ? `: "${r.decisionNote}"` : ""}
                </p>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <StatusPill status={r.status} />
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
            </div>
          </li>
        );
      })}
    </ul>
  );
}

export function ApprovalQueue({ requests, onDecide }: { requests: TimeOffRequest[]; onDecide: (id: string, approve: boolean, note: string) => Promise<void> }) {
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  if (!requests.length) return <p className="empty">You&apos;re all caught up. Nothing waiting on you.</p>;

  async function decide(id: string, approve: boolean) {
    setBusy(id);
    try {
      await onDecide(id, approve, notes[id] ?? "");
    } finally {
      setBusy(null);
    }
  }

  return (
    <ul className="space-y-3">
      {requests.map((r) => (
        <li key={r.id} className="rounded-xl border border-slate-200 p-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="font-medium text-slate-900">{r.employee.name}</p>
            <p className="text-sm text-slate-600">
              {r.hours}h {label(r.leaveType)}
            </p>
          </div>
          <p className="text-sm text-slate-600">{formatRange(r.startDate, r.endDate)}</p>
          {r.reason && <p className="mt-1 text-sm italic text-slate-500">&ldquo;{r.reason}&rdquo;</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <input
              aria-label={`Note to ${r.employee.name}`}
              className="input mt-0 min-w-40 flex-1"
              placeholder="Optional note"
              value={notes[r.id] ?? ""}
              onChange={(e) => setNotes((n) => ({ ...n, [r.id]: e.target.value }))}
            />
            <button className="btn-primary" disabled={busy === r.id} onClick={() => decide(r.id, true)}>
              Approve
            </button>
            <button className="btn-secondary" disabled={busy === r.id} onClick={() => decide(r.id, false)}>
              Decline
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

const timeAgo = (iso: string) => {
  const s = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
};

export function Inbox({ notifications }: { notifications: Notification[] }) {
  if (!notifications.length) return <p className="empty">No notifications.</p>;
  return (
    <ul className="space-y-3">
      {notifications.map((n) => (
        <li key={n.id}>
          <p className="text-sm font-medium text-slate-900">{n.title}</p>
          <p className="text-sm text-slate-600">{n.body}</p>
          <p className="text-xs text-slate-400">{timeAgo(n.createdAt)}</p>
        </li>
      ))}
    </ul>
  );
}

export function JobsPanel({ jobs }: { jobs: Job[] }) {
  if (!jobs.length) return <p className="empty">Queue is empty. Submit or approve a request to see jobs flow through.</p>;
  return (
    <table className="w-full text-left text-xs">
      <thead className="text-slate-500">
        <tr>
          <th className="py-1 pr-2 font-medium">#</th>
          <th className="py-1 font-medium">Job</th>
          <th className="py-1 font-medium">Status</th>
          <th className="py-1 text-right font-medium">Tries</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {jobs.map((j) => (
          <tr key={j.id} title={j.lastError ?? undefined}>
            <td className="py-1.5 pr-2 text-slate-400">{j.id}</td>
            <td className="py-1.5 font-mono text-slate-700">{j.type}</td>
            <td className="py-1.5">
              <StatusPill status={j.status} />
            </td>
            <td className="py-1.5 text-right text-slate-500">{j.attempts}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
