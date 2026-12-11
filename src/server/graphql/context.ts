import DataLoader from "dataloader";
import type { Pool } from "pg";
import { getPool } from "../db";
import type { EmployeeRow } from "../timeOff";

export interface Context {
  db: Pool;
  viewer: EmployeeRow | null;
  loaders: ReturnType<typeof createLoaders>;
}

/** Per-request loaders batch "employee by id" lookups, so a list of 50 requests is 1 query, not 50 (the N+1 problem). */
export function createLoaders(db: Pool) {
  return {
    employee: new DataLoader<number, EmployeeRow | null>(async (ids) => {
      const { rows } = await db.query<EmployeeRow>("SELECT * FROM employees WHERE id = ANY($1::int[])", [ids]);
      const byId = new Map(rows.map((r) => [r.id, r]));
      return ids.map((id) => byId.get(id) ?? null);
    }),
  };
}

/**
 * Demo authentication: the UI sends the chosen employee's id in a header.
 * In production this would come from a verified session or JWT (e.g. SSO), never a header the client controls.
 */
export async function buildContext(request: Request, db: Pool = getPool()): Promise<Context> {
  const loaders = createLoaders(db);
  const raw = request.headers.get("x-demo-user");
  const id = raw && /^\d+$/.test(raw) ? Number(raw) : null;
  const viewer = id ? await loaders.employee.load(id) : null;
  return { db, viewer, loaders };
}
