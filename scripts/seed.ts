import { closePool, getPool } from "../src/server/db";
import { seed } from "../src/server/seed";

seed(getPool())
  .then(() => console.log("Seeded the demo company (4 employees, holidays, balances, sample requests)."))
  .catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  })
  .finally(closePool);
