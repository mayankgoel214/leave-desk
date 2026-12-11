/**
 * Background worker: polls the jobs table and runs handlers.
 * Run several copies to scale out; SKIP LOCKED keeps them from colliding.
 */
import { closePool, getPool } from "../src/server/db";
import { processNext } from "../src/server/queue";
import { handlers } from "../src/server/jobs/handlers";

const POLL_MS = Number(process.env.WORKER_POLL_MS ?? 1000);
let stopping = false;

const log = (event: string, data: Record<string, unknown> = {}) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), event, ...data }));

async function main() {
  const db = getPool();
  log("worker.started", { pollMs: POLL_MS, handlers: Object.keys(handlers) });

  while (!stopping) {
    try {
      const result = await processNext(db, handlers);
      if (result.outcome === "empty") {
        await new Promise((r) => setTimeout(r, POLL_MS));
        continue;
      }
      log(`job.${result.outcome}`, { id: result.job.id, type: result.job.type, attempt: result.job.attempts + 1, error: result.error });
    } catch (err) {
      log("worker.error", { error: (err as Error).message });
      await new Promise((r) => setTimeout(r, POLL_MS * 5));
    }
  }

  await closePool();
  log("worker.stopped");
}

// Finish the job in hand, then exit (no half-processed work on deploys).
for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log("worker.stopping", { signal: sig });
    stopping = true;
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
