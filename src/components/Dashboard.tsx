"use client";

import { useEffect, useState } from "react";
import { gqlRequest, useGraphQL } from "@/lib/graphql-client";
import { todayISO } from "@/lib/pto";
import type { EmployeeSummary, Job, Me, Notification, SubmitInput, TimeOffRequest } from "@/lib/types";
import { RequestForm } from "./RequestForm";
import { ApprovalQueue, BalanceCards, Inbox, JobsPanel, MyRequests } from "./Panels";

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
      setTimeout(() => setToast(null), 3000);
    }
  }

  const me = dash.data?.me;
  const isOwner = me && !me.manager;
  const isManager = (me?.directReports.length ?? 0) > 0;
  const period = today.slice(0, 7);

  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-6 py-4">
          <div className="flex items-center gap-2">
            <div className="grid h-8 w-8 place-items-center rounded-lg bg-teal-600 text-sm font-bold text-white" aria-hidden>
              LD
            </div>
            <div>
              <p className="font-semibold text-slate-900">Leave Desk</p>
              <p className="text-xs text-slate-500">Brightside Studio · demo company</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <label className="text-sm text-slate-600">
              Viewing as{" "}
              <select className="input mt-0 inline-block w-auto py-1.5" value={userId ?? ""} onChange={(e) => setUserId(Number(e.target.value))}>
                {employees.data?.employees.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name} · {e.title}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn-link" onClick={() => mutate(RESET, {}, "Demo data restored.")}>
              Reset demo
            </button>
          </div>
        </div>
      </header>

      {toast && (
        <div role="status" className="fixed bottom-6 left-1/2 z-10 -translate-x-1/2 rounded-lg bg-slate-900 px-4 py-2 text-sm text-white shadow-lg">
          {toast}
        </div>
      )}

      <main className="mx-auto grid max-w-6xl gap-6 px-6 py-8 lg:grid-cols-[1fr_340px]">
        {dash.error && <p className="text-rose-700 lg:col-span-2">Couldn&apos;t load: {dash.error}</p>}
        {!me && !dash.error && <p className="text-slate-500">Loading…</p>}

        {me && (
          <>
            <div className="space-y-6">
              <section>
                <h1 className="text-xl font-semibold text-slate-900">Hi {me.name.split(" ")[0]}</h1>
                <p className="text-sm text-slate-500">
                  {me.title}
                  {me.manager ? ` · reports to ${me.manager.name}` : " · account owner"}
                </p>
              </section>

              <BalanceCards balances={me.balances} hoursPerDay={me.hoursPerDay} />

              {isManager && (
                <section className="card">
                  <h2 className="card-title">
                    Waiting on you{" "}
                    {dash.data!.pendingApprovals.length > 0 && <span className="pill ml-1 bg-teal-100 text-teal-800">{dash.data!.pendingApprovals.length}</span>}
                  </h2>
                  <ApprovalQueue
                    requests={dash.data!.pendingApprovals}
                    onDecide={(id, approve, note) => mutate(DECIDE, { id, approve, note }, approve ? "Approved. The employee will be notified." : "Declined. The employee will be notified.")}
                  />
                </section>
              )}

              <div className="grid gap-6 md:grid-cols-2">
                <section className="card">
                  <h2 className="card-title">Request time off</h2>
                  <RequestForm
                    key={me.id}
                    balances={me.balances}
                    holidays={dash.data!.holidays.map((h) => h.date)}
                    hoursPerDay={me.hoursPerDay}
                    today={today}
                    onSubmit={(input: SubmitInput) => mutate(SUBMIT, { input })}
                  />
                </section>
                <section className="card">
                  <h2 className="card-title">My requests</h2>
                  <MyRequests requests={dash.data!.myRequests} today={today} onCancel={(id) => mutate(CANCEL, { id }, "Request withdrawn.")} />
                </section>
              </div>
            </div>

            <aside className="space-y-6">
              <section className="card">
                <h2 className="card-title">Inbox</h2>
                <Inbox notifications={live.data?.notifications ?? []} />
              </section>
              <section className="card">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="card-title mb-0">Background jobs</h2>
                  <span className="text-xs text-slate-400">live</span>
                </div>
                <JobsPanel jobs={live.data?.recentJobs ?? []} />
                {isOwner && (
                  <button className="btn-secondary mt-4 w-full" onClick={() => mutate(ACCRUE, { period }, `Accrual for ${period} queued.`)}>
                    Run {period} accrual
                  </button>
                )}
              </section>
            </aside>
          </>
        )}
      </main>
    </div>
  );
}
