"use client";

import { useEffect, useState } from "react";
import { gqlRequest, useGraphQL } from "@/lib/graphql-client";
import { todayISO } from "@/lib/pto";
import type { EmployeeSummary, Job, Me, Notification, SubmitInput, TimeOffRequest } from "@/lib/types";
import { RequestForm } from "./RequestForm";
import { ApprovalQueue, BalanceTable, Inbox, JobsPanel, MyRequests, Panel } from "./Panels";

const EMPLOYEES = /* GraphQL */ `query Employees { employees { id name title } }`;

const DASHBOARD = /* GraphQL */ `
  query Dashboard {
    me {
      id name title hoursPerDay
      manager { id name title }
      directReports { id name title }
      balances { leaveType booked pending available }
    }
    holidays { date name }
    myRequests { id leaveType startDate endDate hours reason status decisionNote decidedBy { id name title } employee { id name title } }
    pendingApprovals { id leaveType startDate endDate hours reason status decisionNote decidedBy { id name title } employee { id name title } }
  }
`;

// Polled so the worker's output (notifications, job status) shows up without a refresh.
const LIVE = /* GraphQL */ `
  query Live {
    notifications { id title body createdAt }
    recentJobs(limit: 8) { id type status attempts lastError createdAt finishedAt }
  }
`;

const SUBMIT = /* GraphQL */ `mutation Submit($input: SubmitTimeOffInput!) { submitTimeOff(input: $input) { id } }`;
const DECIDE = /* GraphQL */ `mutation Decide($id: ID!, $approve: Boolean!, $note: String) { decideTimeOff(id: $id, approve: $approve, note: $note) { id status } }`;
const CANCEL = /* GraphQL */ `mutation Cancel($id: ID!) { cancelTimeOff(id: $id) { id status } }`;
const ACCRUE = /* GraphQL */ `mutation Accrue($period: String!) { runMonthlyAccrual(period: $period) { id } }`;
const RESET = /* GraphQL */ `mutation Reset { resetDemo }`;

const STORAGE_KEY = "leave-desk:user";
const NAV = ["Home", "Time Off", "Pay", "Benefits", "My Team", "Documents", "Reports"];

const initials = (name: string) =>
  name
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2);

export function Dashboard() {
  const [userId, setUserId] = useState<number | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const today = todayISO(Intl.DateTimeFormat().resolvedOptions().timeZone);

  useEffect(() => {
    setUserId(Number(localStorage.getItem(STORAGE_KEY)) || 3);
  }, []);
  useEffect(() => {
    if (userId) localStorage.setItem(STORAGE_KEY, String(userId));
  }, [userId]);

  const employees = useGraphQL<{ employees: EmployeeSummary[] }>(EMPLOYEES, {}, null);
  const dash = useGraphQL<{ me: Me | null; holidays: { date: string; name: string }[]; myRequests: TimeOffRequest[]; pendingApprovals: TimeOffRequest[] }>(
    DASHBOARD, {}, userId, { skip: !userId },
  );
  const live = useGraphQL<{ notifications: Notification[]; recentJobs: Job[] }>(LIVE, {}, userId, { skip: !userId, pollMs: 1500 });

  async function mutate(query: string, variables: Record<string, unknown>, message?: string) {
    await gqlRequest(query, variables, userId);
    await Promise.all([dash.refetch(), live.refetch()]);
    if (message) {
      setToast(message);
      setTimeout(() => setToast(null), 3500);
    }
  }

  const me = dash.data?.me;
  const isOwner = me && !me.manager;
  const isManager = (me?.directReports.length ?? 0) > 0;
  const period = today.slice(0, 7);
  const upcoming = dash.data?.holidays.filter((h) => h.date >= today).slice(0, 3) ?? [];

  return (
    <div className="flex min-h-screen bg-canvas text-ink">
      <nav aria-label="Main" className="hidden w-52 shrink-0 flex-col bg-nav text-white md:flex">
        <div className="border-b border-white/10 px-4 py-4">
          <p className="text-[15px] font-bold tracking-wide">LEAVE DESK</p>
          <p className="text-[11px] text-white/60">HR Platform</p>
        </div>
        <ul className="py-2 text-[13px]">
          {NAV.map((item) => {
            const active = item === "Time Off";
            return (
              <li key={item}>
                <span
                  aria-current={active ? "page" : undefined}
                  className={`block border-l-[3px] px-4 py-2 ${active ? "border-accent bg-nav-hover font-bold text-white" : "border-transparent text-white/70"}`}
                >
                  {item}
                </span>
              </li>
            );
          })}
        </ul>
        <p className="mt-auto px-4 py-3 text-[11px] leading-snug text-white/45">Demo project. Only Time Off is implemented.</p>
      </nav>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-white px-6 py-2.5">
          <p className="text-[13px] text-muted">
            <span className="font-bold text-ink">Brightside Studio LLC</span> · Company ID 004-2187
          </p>
          <div className="flex items-center gap-3">
            <label className="text-[13px] text-muted">
              Viewing as{" "}
              <select className="input mt-0 inline-block w-auto py-1" value={userId ?? ""} onChange={(e) => setUserId(Number(e.target.value))}>
                {employees.data?.employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} · {e.title}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn-link" onClick={() => mutate(RESET, {}, "Sample data restored.")}>
              Reset demo
            </button>
            {me && (
              <span aria-hidden className="grid h-8 w-8 place-items-center rounded-full bg-nav text-[11px] font-bold text-white">
                {initials(me.name)}
              </span>
            )}
          </div>
        </header>

        {toast && (
          <div role="status" className="border-b border-[#b7dcc3] bg-[#eaf6ee] px-6 py-2 text-[13px] font-bold text-[#1c7a3e]">
            {toast}
          </div>
        )}

        <main className="px-6 py-5">
          {dash.error && <p className="text-[#b3261e]">Unable to load this page: {dash.error}</p>}
          {!me && !dash.error && <p className="text-muted">Loading…</p>}

          {me && (
            <>
              <p className="text-xs text-muted">Home / Time Off</p>
              <div className="mb-4 mt-1 flex flex-wrap items-end justify-between gap-2 border-b border-line pb-3">
                <div>
                  <h1 className="text-[22px] font-bold leading-tight">Time Off</h1>
                  <p className="text-[13px] text-muted">
                    {me.name} · {me.title} · {me.manager ? `Reports to ${me.manager.name}` : "Account owner"}
                  </p>
                </div>
                <p className="text-xs text-muted">
                  Standard day: {me.hoursPerDay} hrs · As of {new Date(`${today}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC" })}
                </p>
              </div>

              <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="min-w-0 space-y-4">
                  {isManager && (
                    <Panel title="Requests awaiting your approval" count={dash.data!.pendingApprovals.length}>
                      <div className="overflow-x-auto">
                        <ApprovalQueue
                          requests={dash.data!.pendingApprovals}
                          onDecide={(id, approve, note) => mutate(DECIDE, { id, approve, note }, approve ? "Request approved. The employee has been notified." : "Request declined. The employee has been notified.")}
                        />
                      </div>
                    </Panel>
                  )}

                  <Panel title="Balances">
                    <div className="overflow-x-auto">
                      <BalanceTable balances={me.balances} hoursPerDay={me.hoursPerDay} />
                    </div>
                  </Panel>

                  <Panel title="My requests">
                    <div className="overflow-x-auto">
                      <MyRequests requests={dash.data!.myRequests} today={today} onCancel={(id) => mutate(CANCEL, { id }, "Request withdrawn.")} />
                    </div>
                  </Panel>

                  <Panel title="Background jobs" aside={<span className="text-[11px] text-muted">Refreshes automatically</span>}>
                    <JobsPanel jobs={live.data?.recentJobs ?? []} />
                    {isOwner && (
                      <div className="border-t border-line px-4 py-3">
                        <button className="btn-secondary" onClick={() => mutate(ACCRUE, { period }, `Accrual for ${period} has been queued.`)}>
                          Run {period} accrual
                        </button>
                      </div>
                    )}
                  </Panel>
                </div>

                <aside className="space-y-4">
                  <Panel title="Request time off">
                    <div className="panel-body">
                      <RequestForm
                        key={me.id}
                        balances={me.balances}
                        holidays={dash.data!.holidays.map((h) => h.date)}
                        hoursPerDay={me.hoursPerDay}
                        today={today}
                        onSubmit={(input: SubmitInput) => mutate(SUBMIT, { input })}
                      />
                    </div>
                  </Panel>

                  <Panel title="Notifications">
                    <Inbox notifications={live.data?.notifications ?? []} />
                  </Panel>

                  <Panel title="Upcoming company holidays">
                    <ul className="panel-body space-y-1 text-[13px]">
                      {upcoming.map((h) => (
                        <li key={h.date} className="flex justify-between gap-3">
                          <span>{h.name}</span>
                          <span className="tabular-nums text-muted">{new Date(`${h.date}T00:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC" })}</span>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                </aside>
              </div>
            </>
          )}
        </main>
      </div>
    </div>
  );
}
