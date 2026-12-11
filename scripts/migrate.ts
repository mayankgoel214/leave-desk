import { closePool, getPool } from "../src/server/db";
import { migrate } from "../src/server/migrate";

migrate(getPool())
  .then((applied) => console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Database is up to date."))
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(closePool);
