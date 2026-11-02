// Applies pending migrations: pnpm db:migrate (reads DATABASE_URL from .env).
import { createDb } from "./index.ts";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  console.error("DATABASE_URL is not set");
  process.exit(1);
}

const handle = createDb(databaseUrl);
try {
  await handle.migrate();
  console.log("Migrations applied");
} finally {
  await handle.close();
}
