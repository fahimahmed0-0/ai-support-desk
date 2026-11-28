import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { sql } from "drizzle-orm";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import * as schema from "./schema/index.ts";

export { schema };

/** Works with both the node-postgres client (servers) and PGlite (local mode, tests). */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export interface DbHandle {
  db: Database;
  /** Set in pglite mode, so the job queue can share the in-process database. */
  pglite?: PGlite;
  /** Set for a real PostgreSQL server. */
  connectionString?: string;
  migrate: () => Promise<void>;
  close: () => Promise<void>;
}

const migrationsFolder = fileURLToPath(new URL("../migrations", import.meta.url));

/** In-process PostgreSQL. `dataDir` undefined = in memory. */
export function createPgliteDb(dataDir?: string): DbHandle {
  // PGlite creates only the last folder of the path; a fresh checkout has no .data/ yet.
  if (dataDir) mkdirSync(path.dirname(path.resolve(dataDir)), { recursive: true });
  const client = new PGlite({ ...(dataDir ? { dataDir } : {}), extensions: { vector } });
  const db = drizzlePglite({ client, schema });
  return {
    db,
    pglite: client,
    migrate: () => migratePglite(db, { migrationsFolder }),
    close: () => client.close(),
  };
}

/**
 * `postgres://…` connects to a server. `pglite:<folder>` (or `pglite:memory`) runs
 * PostgreSQL inside this process, so local development needs no Docker.
 */
export function createDb(databaseUrl: string): DbHandle {
  if (databaseUrl.startsWith("pglite:")) {
    const location = databaseUrl.slice("pglite:".length);
    return createPgliteDb(location === "memory" || location === "" ? undefined : location);
  }
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    query_timeout: 30_000,
  });
  const db = drizzlePg({ client: pool, schema });
  return {
    db,
    connectionString: databaseUrl,
    migrate: () => migratePg(db, { migrationsFolder }),
    close: () => pool.end(),
  };
}

/** Throws when the database does not answer. Used by GET /ready. */
export async function pingDb(db: Database): Promise<void> {
  await db.execute(sql`select 1`);
}

/** A pgvector literal for raw SQL: [0.1,0.2,…]. */
export function toVector(values: number[]): string {
  return `[${values.join(",")}]`;
}
