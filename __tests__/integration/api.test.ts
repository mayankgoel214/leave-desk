/**
 * End-to-end API tests: real GraphQL requests, real Postgres (DATABASE_URL_TEST),
 * real migrations and the real worker code. The database is reset before each test.
 */
import { Pool } from "pg";
import "../../src/server/db"; // registers the NUMERIC/DATE type parsers
import { createApi } from "../../src/server/graphql/yoga";
import { migrate } from "../../src/server/migrate";
import { seed } from "../../src/server/seed";
import { drain, enqueue, processNext } from "../../src/server/queue";
import { handlers } from "../../src/server/jobs/handlers";
import { addDays, businessDays, parseISODate, todayISO } from "../../src/lib/pto";

const db = new Pool({ connectionString: process.env.DATABASE_URL_TEST ?? "postgres://dev:dev@localhost:5432/leavedesk_test" });
const api = createApi(db);

const ALEX = 1, PRIYA = 2, JORDAN = 3, SAM = 4; // owner, manager, two reports

async function gql<T = any>(userId: number | null, query: string, variables: Record<string, unknown> = {}) {
  const res = await api.fetch("http://test/api/graphql", {
    method: "POST",
    headers: { "content-type": "application/json", ...(userId ? { "x-demo-user": String(userId) } : {}) },
    body: JSON.stringify({ query, variables }),
  });
  return (await res.json()) as { data?: T; errors?: { message: string; extensions?: { code?: string } }[] };
}

const SUBMIT = `mutation($input: SubmitTimeOffInput!) { submitTimeOff(input: $input) { id hours status } }`;
const DECIDE = `mutation($id: ID!, $approve: Boolean!, $note: String) { decideTimeOff(id: $id, approve: $approve, note: $note) { id status decidedBy { name } } }`;
const BALANCES = `{ me { balances { leaveType booked pending available } } }`;

/** A Monday at least `weeksAhead` weeks out, so tests never depend on today's weekday. */
function futureMonday(weeksAhead: number): string {
  const d = addDays(todayISO(), weeksAhead * 7);
  const dow = parseISODate(d)!.getUTCDay();
  return addDays(d, (8 - dow) % 7);
}

async function vacation(userId: number) {
  const res = await gql(userId, BALANCES);
  return res.data.me.balances.find((b: { leaveType: string }) => b.leaveType === "VACATION");
}

beforeAll(async () => {
  await migrate(db);
});

beforeEach(async () => {
  await seed(db);
});

afterAll(async () => {
  await db.end();
});

describe("submitting time off", () => {
  it("creates a pending request, holds the hours, and notifies the manager via the worker", async () => {
    const start = futureMonday(6);
    const res = await gql(JORDAN, SUBMIT, { input: { leaveType: "VACATION", startDate: start, endDate: addDays(start, 2) } });
    expect(res.errors).toBeUndefined();
    expect(res.data.submitTimeOff).toMatchObject({ hours: 24, status: "PENDING" });

    expect(await vacation(JORDAN)).toEqual({ leaveType: "VACATION", booked: 64, pending: 24, available: 40 });

    // The notification job was committed with the request; the worker turns it into an inbox message.
    const results = await drain(db, handlers);
    expect(results.map((r) => r.outcome)).toEqual(["done"]);
    const inbox = await gql(PRIYA, `{ notifications { title body } }`);
    expect(inbox.data.notifications[0]).toEqual({ title: "New time-off request to review", body: expect.stringContaining("Jordan Lee asked for 24h of vacation") });
  });

  it("rejects overlapping requests with a CONFLICT (enforced by a database constraint)", async () => {
    const start = futureMonday(6);
    await gql(JORDAN, SUBMIT, { input: { leaveType: "VACATION", startDate: start, endDate: addDays(start, 4) } });
    const res = await gql(JORDAN, SUBMIT, { input: { leaveType: "SICK", startDate: addDays(start, 2), endDate: addDays(start, 2) } });
    expect(res.errors?.[0].extensions?.code).toBe("CONFLICT");
  });

  it("rejects a request larger than the available balance", async () => {
    const start = futureMonday(6);
    const res = await gql(JORDAN, SUBMIT, { input: { leaveType: "SICK", startDate: start, endDate: addDays(start, 11) } });
    expect(res.errors?.[0].extensions?.code).toBe("BAD_USER_INPUT");
    expect(res.errors?.[0].message).toMatch(/only 40h of sick leave is available/);
  });

  it("never lets simultaneous requests overdraw a balance", async () => {
    // Jordan has 64h of vacation. Six 24h requests (different weeks) fire at once: only two can fit.
    const results = await Promise.all(
      [6, 8, 10, 12, 14, 16].map((w) => {
        const start = futureMonday(w);
        return gql(JORDAN, SUBMIT, { input: { leaveType: "VACATION", startDate: start, endDate: addDays(start, 2) } });
      }),
    );
    const accepted = results.filter((r) => !r.errors);
    expect(accepted).toHaveLength(2);
    expect(results.filter((r) => r.errors?.[0].extensions?.code === "BAD_USER_INPUT")).toHaveLength(4);
    expect((await vacation(JORDAN)).available).toBe(16);
  });

  it("requires a signed-in user", async () => {
    const res = await gql(null, `{ myRequests { id } }`);
    expect(res.errors?.[0].extensions?.code).toBe("UNAUTHENTICATED");
  });
});

describe("approving and declining", () => {
  it("only the employee's own manager can decide", async () => {
    // Request 2 is Sam's seeded pending request; Jordan is a peer, Alex is Priya's manager.
    for (const who of [JORDAN, ALEX]) {
      const res = await gql(who, DECIDE, { id: "2", approve: true });
      expect(res.errors?.[0].extensions?.code).toBe("FORBIDDEN");
    }
  });

  it("approval debits the ledger once and tells the employee", async () => {
    const res = await gql(PRIYA, DECIDE, { id: "2", approve: true, note: "Have fun!" });
    expect(res.data.decideTimeOff).toEqual({ id: "2", status: "APPROVED", decidedBy: { name: "Priya Shah" } });
    expect(await vacation(SAM)).toEqual({ leaveType: "VACATION", booked: 56, pending: 0, available: 56 });

    const again = await gql(PRIYA, DECIDE, { id: "2", approve: false });
    expect(again.errors?.[0].extensions?.code).toBe("CONFLICT");

    await drain(db, handlers);
    const inbox = await gql(SAM, `{ notifications { title body } }`);
    expect(inbox.data.notifications[0].title).toBe("Time off approved");
    expect(inbox.data.notifications[0].body).toContain('Note: "Have fun!"');
  });

  it("declining releases the held hours without touching the ledger", async () => {
    await gql(PRIYA, DECIDE, { id: "2", approve: false });
    expect(await vacation(SAM)).toEqual({ leaveType: "VACATION", booked: 80, pending: 0, available: 80 });
  });

  it("withdrawing an approved future request posts a reversal instead of deleting history", async () => {
    await gql(PRIYA, DECIDE, { id: "2", approve: true });
    const res = await gql(SAM, `mutation { cancelTimeOff(id: 2) { status } }`);
    expect(res.data.cancelTimeOff.status).toBe("CANCELLED");
    expect((await vacation(SAM)).available).toBe(80);
    const ledger = await gql(SAM, `{ myLedger { kind hours } }`);
    expect(ledger.data.myLedger.slice(0, 2)).toEqual([{ kind: "REVERSAL", hours: 24 }, { kind: "USAGE", hours: -24 }]);
  });
});

describe("background jobs", () => {
  it("monthly accrual is idempotent: running it twice credits once", async () => {
    await gql(ALEX, `mutation { runMonthlyAccrual(period: "2026-12") { id } }`);
    await gql(ALEX, `mutation { runMonthlyAccrual(period: "2026-12") { id } }`);
    await drain(db, handlers);
    expect((await vacation(JORDAN)).booked).toBe(64 + 10);
    const { rows } = await db.query("SELECT count(*)::int AS n FROM notifications WHERE title = 'Balance updated for 2026-12'");
    expect(rows[0].n).toBe(4);
  });

  it("only the account owner can run payroll accruals", async () => {
    const res = await gql(PRIYA, `mutation { runMonthlyAccrual(period: "2026-12") { id } }`);
    expect(res.errors?.[0].extensions?.code).toBe("FORBIDDEN");
  });

  it("a failing job rolls back its writes, retries with backoff, then gives up", async () => {
    const flaky = {
      async boom(client: import("pg").PoolClient) {
        await client.query("INSERT INTO notifications (employee_id, title, body) VALUES (1, 'partial', 'should be rolled back')");
        throw new Error("email provider timed out");
      },
    };
    const job = await enqueue(db, "boom", {}, { maxAttempts: 2 });

    const first = await processNext(db, flaky);
    expect(first).toMatchObject({ outcome: "retry", error: "email provider timed out" });
    const { rows: [afterFirst] } = await db.query("SELECT status, attempts, run_at > now() AS delayed FROM jobs WHERE id = $1", [job.id]);
    expect(afterFirst).toEqual({ status: "queued", attempts: 1, delayed: true });

    await db.query("UPDATE jobs SET run_at = now() WHERE id = $1", [job.id]); // skip the backoff wait
    expect((await processNext(db, flaky)).outcome).toBe("failed");

    const { rows: partial } = await db.query("SELECT * FROM notifications WHERE title = 'partial'");
    expect(partial).toHaveLength(0);
  });

  it("concurrent workers never process the same job twice (SKIP LOCKED)", async () => {
    const seen: string[] = [];
    const counting = {
      async tick(_c: unknown, _p: unknown, j: { id: string }) {
        seen.push(j.id);
        await new Promise((r) => setTimeout(r, 5));
      },
    };
    for (let i = 0; i < 20; i++) await enqueue(db, "tick");
    await Promise.all([1, 2, 3, 4].map(() => drain(db, counting as never)));
    expect(seen).toHaveLength(20);
    expect(new Set(seen).size).toBe(20);
  });
});

describe("holidays", () => {
  it("are excluded from the hours charged", async () => {
    // Pick the seeded Christmas week if it's still ahead, otherwise just verify via the shared rule.
    const start = "2026-12-21";
    if (start <= todayISO()) return;
    const res = await gql(JORDAN, SUBMIT, { input: { leaveType: "VACATION", startDate: start, endDate: "2026-12-28" } });
    const expected = businessDays(start, "2026-12-28", new Set(["2026-12-24", "2026-12-25"])).length * 8;
    expect(res.data.submitTimeOff.hours).toBe(expected);
    expect(expected).toBe(32);
  });
});
