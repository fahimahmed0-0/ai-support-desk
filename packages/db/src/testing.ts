// An in-memory PostgreSQL (PGlite + pgvector) with every migration applied.
// Tests use it so they run without Docker or a network database.
import { createPgliteDb, type DbHandle } from "./index.ts";

export async function createTestDb(): Promise<DbHandle> {
  const handle = createPgliteDb();
  await handle.migrate();
  return handle;
}
