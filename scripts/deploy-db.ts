/**
 * Runs on deploy (see "vercel-build"): apply pending migrations, and seed the
 * demo company only if the database is empty, so redeploys never wipe data.
 */
import { Pool } from "pg";
import { migrate } from "../src/server/migrate";
import { seed } from "../src/server/seed";

async function main() {
  // Migrations take a session-level advisory lock, so prefer a direct (unpooled) connection when the host offers one.
  const connectionString = process.env.DATABASE_URL_UNPOOLED ?? process.env.DATABASE_URL;
  if (!connectionString) {
    console.log("No DATABASE_URL set; skipping database setup.");
    return;
  }
  const db = new Pool({ connectionString, max: 2 });
  try {
    const applied = await migrate(db);
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date.");
    const { rows } = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM employees");
    if (rows[0].n === 0) {
      await seed(db);
      console.log("Seeded the demo company.");
    }
  } finally {
    await db.end();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
