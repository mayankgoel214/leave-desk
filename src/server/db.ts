import { Pool, type PoolClient, types } from "pg";

// NUMERIC comes back as a string by default (to avoid float loss); hours fit comfortably in a double.
types.setTypeParser(1700, (v) => parseFloat(v));
// DATE comes back as a JS Date in local time by default; keep it as "YYYY-MM-DD" so it never shifts.
types.setTypeParser(1082, (v) => v);

export type Db = Pool;
export type Queryable = Pool | PoolClient;

let pool: Pool | undefined;

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL ?? "postgres://dev:dev@localhost:5432/leavedesk",
      max: Number(process.env.PG_POOL_MAX ?? 10),
      ssl: process.env.PGSSL === "1" ? { rejectUnauthorized: false } : undefined,
    });
  }
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

/** Run fn inside a transaction; commit on success, roll back on any error. */
export async function withTx<T>(db: Pool, fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
