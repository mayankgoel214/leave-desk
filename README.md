# Leave Desk

Time-off requests and approvals for a small business. An employee asks for days off, their manager approves or declines, balances update, and everyone is notified. Payroll accruals run in the background.

I built it as a focused, end-to-end slice of the kind of HR workflow a PEO runs for thousands of small businesses every day. It exercises the whole stack: a **Next.js + React** front end, a **GraphQL API in TypeScript on Node.js**, **PostgreSQL** with versioned migrations, a **background worker** on a Postgres-backed queue, and **Jest + React Testing Library** tests running in CI.

**Live demo: https://leave-desk-six.vercel.app** · use the *Viewing as* menu to switch between employee, manager and owner.

> It's an original demo with a made-up company ("Brightside Studio"). It isn't affiliated with any HR provider.

| Employee: live preview while booking | Manager: approval queue, inbox, live job queue |
| --- | --- |
| ![Employee view](docs/employee.png) | ![Manager view](docs/manager.png) |

## What it does

| As an employee | As a manager | As the account owner |
| --- | --- | --- |
| See vacation and sick balances (available, pending) | See a queue of requests waiting on you | Run the monthly accrual for everyone |
| Request time off, with a live preview of business days and hours | Approve or decline with a note | |
| Withdraw a pending request, or an approved one that hasn't started | | |
| Get inbox notifications when a request is decided | Get notified about new requests | Everyone is notified of what they earned |

Use the **Viewing as** menu to switch between the four people in the demo company. **Reset demo** restores the sample data.

## Architecture

```mermaid
flowchart LR
  subgraph Browser
    UI["Next.js + React<br/>RequestForm, ApprovalQueue,<br/>Inbox, JobsPanel"]
  end

  subgraph "Next.js server (Node.js)"
    API["GraphQL API<br/>(graphql-yoga)<br/>/api/graphql"]
    RULES["Shared rules<br/>src/lib/pto.ts"]
    SVC["Services<br/>submit / decide / cancel<br/>(one transaction each)"]
  end

  subgraph PostgreSQL
    REQ[(time_off_requests)]
    LEDGER[(pto_ledger)]
    JOBS[(jobs)]
    NOTE[(notifications)]
  end

  W["Worker process<br/>worker/index.ts"]

  UI -- "queries / mutations" --> API
  UI -. "same rules for live preview" .-> RULES
  API --> SVC
  SVC --> RULES
  SVC -- "1 transaction:<br/>change + enqueue job" --> REQ & LEDGER & JOBS
  W -- "claim: FOR UPDATE SKIP LOCKED" --> JOBS
  W -- "writes" --> NOTE & LEDGER
  UI -- "polls every 1.5s" --> API
```

### The flow of one approval

1. Priya clicks **Approve**. The `decideTimeOff` mutation opens a transaction, locks the request row, and checks that Priya is the employee's manager and the request is still pending.
2. In that **same transaction** it updates the request, appends a `USAGE` line of −24h to the ledger, and inserts a `notify.request_decided` job. Either all three happen or none do (a transactional outbox).
3. The worker claims the job with `SELECT … FOR UPDATE SKIP LOCKED` and writes Sam's notification. The job is marked done in the same transaction as the notification.
4. The UI polls, so Sam's inbox and the **Background jobs** panel update within about a second.

## Design decisions worth talking about

- **Balances are a ledger, not a number.** Every change (opening balance, accrual, usage, reversal) is an append-only row in `pto_ledger`, and a balance is `SUM(hours)`. Withdrawing an approved request posts a `REVERSAL` instead of editing history. That's how payroll systems stay auditable.
- **The database enforces the rules that matter most.**
  - An exclusion constraint (`btree_gist` + `daterange &&`) makes overlapping live requests impossible, even if two browser tabs race.
  - Partial unique indexes make the monthly accrual and request debits idempotent.
- **No double-spending.** Submitting locks the employee row (`SELECT … FOR UPDATE`) before checking the balance. A test fires six requests at once and asserts that only the two that fit are accepted. Without the lock, five get through, and the test catches it.
- **One set of rules, two places.** `src/lib/pto.ts` (business days, holidays, balance checks) runs in the browser for the instant preview and on the server as the real check, so they can't disagree.
- **A queue without new infrastructure.** Jobs live in Postgres, and `SKIP LOCKED` lets any number of workers run safely. Each handler runs in a savepoint: a failure rolls back its partial writes, records the error, and retries with exponential backoff (2s, 4s, 8s, …), then marks the job `failed` after `max_attempts`. At larger scale I'd move to a dedicated queue (SQS, BullMQ/Redis), but the handler interface would stay the same.
- **GraphQL details.**
  - DataLoader batches `employee` lookups, which avoids N+1 queries.
  - Errors carry codes (`BAD_USER_INPUT`, `FORBIDDEN`, `CONFLICT`, …) that the UI shows as-is.
  - Unexpected errors are masked so SQL details never leak.
- **Serverless-friendly.** On a host with no long-running process, setting `INLINE_WORKER=1` makes the API drain the queue after the response is sent (Next.js `after()`). Running that alongside the worker is still safe because of `SKIP LOCKED`.

## Running it locally

You need Node 22+ and PostgreSQL 16 (Docker is easiest).

```bash
docker compose up -d          # Postgres on :5432 with leavedesk and leavedesk_test databases
cp .env.example .env
npm install
npm run db:setup              # run migrations + seed the demo company
npm run dev                   # Next.js on http://localhost:3000 + the worker, side by side
```

| Command | What it does |
| --- | --- |
| `npm run dev` | Web app and worker together (or `npm run dev:web` / `npm run worker` separately) |
| `npm run db:migrate` | Apply new files in `migrations/` (each in a transaction, tracked in `schema_migrations`) |
| `npm run db:seed` | Reset the demo company |
| `npm test` | All tests: unit, component, and API integration against `DATABASE_URL_TEST` |
| `npm run typecheck` | `tsc --noEmit` |

## Tests

There are 35 tests in three Jest projects, and they run on every push in GitHub Actions against a real Postgres service container.

- **Unit (`__tests__/unit`):** business-day math across weekends, holidays, and month and year boundaries; part-time hours; every validation rule; time-zone-safe "today".
- **Component (`__tests__/components`, React Testing Library):** the request form's live preview, its error messages, the disabled and enabled submit button, successful submit and reset, and showing a server-side rejection while keeping the user's input.
- **Integration (`__tests__/integration`):** real GraphQL requests against a real database. They cover:
  - Permissions, overlap conflicts, and balance checks.
  - The race test described above.
  - Ledger debits and reversals.
  - Idempotent accruals.
  - Retry and backoff with rollback of partial writes.
  - Four concurrent workers processing 20 jobs exactly once.

## Project layout

```
migrations/001_init.sql        schema: tables, constraints, indexes
src/lib/pto.ts                 shared time-off rules (browser + server)
src/server/timeOff.ts          submit / decide / cancel, each one transaction
src/server/queue.ts            enqueue, processNext (SKIP LOCKED, savepoint, backoff), drain
src/server/jobs/handlers.ts    notification and accrual jobs
src/server/graphql/            schema, resolvers, context (DataLoader, demo auth), Yoga setup
src/app/api/graphql/route.ts   the API endpoint inside Next.js
src/components/                Dashboard, RequestForm, approval queue, inbox, jobs panel
worker/index.ts                the worker process (graceful shutdown on SIGTERM)
```

## What I'd do next

- **Real authentication.** Right now the demo picks a user with an `x-demo-user` header. Next step would be SSO or OIDC with sessions, and role checks in a GraphQL directive.
- **Policies per company.** Accrual rates, carry-over caps, and waiting periods are hard-coded today; they'd move into tables.
- **Half days and partial hours,** and a team calendar so a manager can see who else is out before approving.
- **Instant job pickup** with `LISTEN/NOTIFY` instead of polling, and email delivery through a provider in the notification handler.
- **Playwright end-to-end tests** for the full employee-to-manager flow.

## How I used AI coding tools

I used Claude Code as a pair programmer, which is the workflow this role describes. I picked the feature and the architecture, and decided which guarantees belong in the database rather than in application code. I used the assistant to:

- Scaffold the boilerplate.
- Draft the SQL and resolvers.
- Generate first versions of the tests.

I then reviewed and adjusted everything. One example: the first version of the concurrency test only raced two requests, and it passed even with the row lock removed, so it proved nothing. I made it race six requests, confirmed it fails without the lock and passes with it, and kept that version. Every rule in this README is covered by a test I've watched fail.
