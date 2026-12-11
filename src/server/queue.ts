import type { Pool, PoolClient } from "pg";
import type { Queryable } from "./db";

export interface Job<P = Record<string, unknown>> {
  id: string;
  type: string;
  payload: P;
  status: "queued" | "done" | "failed";
  attempts: number;
  max_attempts: number;
  run_at: Date;
  last_error: string | null;
  created_at: Date;
  finished_at: Date | null;
}

/** A handler gets the transaction the job was claimed in: its writes commit together with "done". */
export type JobHandler = (client: PoolClient, payload: any, job: Job) => Promise<void>;
export type HandlerMap = Record<string, JobHandler>;

/**
 * Add a job. Pass the transaction client of the business change so the job only
 * exists if that change commits (no "approved but nobody was told" states).
 */
export async function enqueue(db: Queryable, type: string, payload: object = {}, opts: { delaySeconds?: number; maxAttempts?: number } = {}): Promise<Job> {
  const { rows } = await db.query<Job>(
    `INSERT INTO jobs (type, payload, run_at, max_attempts)
     VALUES ($1, $2, now() + make_interval(secs => $3), $4)
     RETURNING *`,
    [type, JSON.stringify(payload), opts.delaySeconds ?? 0, opts.maxAttempts ?? 5],
  );
  return rows[0];
}

/** Exponential backoff: 2s, 4s, 8s ... capped at 5 minutes. */
export function backoffSeconds(attempt: number): number {
  return Math.min(2 ** attempt, 300);
}

export type ProcessResult = { outcome: "empty" } | { outcome: "done" | "retry" | "failed"; job: Job; error?: string };

/**
 * Claim and run one ready job.
 *
 * FOR UPDATE SKIP LOCKED: concurrent workers each grab a different row instead of
 * blocking or double-processing. The handler runs inside a savepoint so that if it
 * throws, its partial writes are undone but we can still record the failure and
 * schedule a retry in the same transaction.
 */
export async function processNext(db: Pool, handlers: HandlerMap): Promise<ProcessResult> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const { rows } = await client.query<Job>(
      `SELECT * FROM jobs
        WHERE status = 'queued' AND run_at <= now()
        ORDER BY run_at, id
        FOR UPDATE SKIP LOCKED
        LIMIT 1`,
    );
    const job = rows[0];
    if (!job) {
      await client.query("COMMIT");
      return { outcome: "empty" };
    }

    await client.query("SAVEPOINT handler");
    try {
      const handler = handlers[job.type];
      if (!handler) throw new Error(`No handler registered for job type "${job.type}"`);
      await handler(client, job.payload, job);
      await client.query(
        `UPDATE jobs SET status = 'done', attempts = attempts + 1, finished_at = now(), last_error = NULL WHERE id = $1`,
        [job.id],
      );
      await client.query("COMMIT");
      return { outcome: "done", job };
    } catch (err) {
      await client.query("ROLLBACK TO SAVEPOINT handler");
      const attempts = job.attempts + 1;
      const exhausted = attempts >= job.max_attempts;
      const message = err instanceof Error ? err.message : String(err);
      await client.query(
        `UPDATE jobs
            SET attempts = $2,
                last_error = $3,
                status = $4,
                run_at = now() + make_interval(secs => $5),
                finished_at = CASE WHEN $4 = 'failed' THEN now() END
          WHERE id = $1`,
        [job.id, attempts, message, exhausted ? "failed" : "queued", backoffSeconds(attempts)],
      );
      await client.query("COMMIT");
      return { outcome: exhausted ? "failed" : "retry", job, error: message };
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Process ready jobs until the queue is empty (or a safety cap is hit). */
export async function drain(db: Pool, handlers: HandlerMap, max = 50): Promise<ProcessResult[]> {
  const results: ProcessResult[] = [];
  for (let i = 0; i < max; i++) {
    const r = await processNext(db, handlers);
    if (r.outcome === "empty") break;
    results.push(r);
  }
  return results;
}
