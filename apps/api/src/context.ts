// Everything a request handler or job needs, built once at start-up and passed down.
// Tests build their own with fakes (memory storage, fake AI, inline jobs).
import type { Database } from "@support-desk/db";
import type { ServerEnv } from "@support-desk/shared";
import type { ProviderRegistry } from "./ai/index.ts";
import type { Embedder } from "./ai/embeddings.ts";
import type { Auth } from "./auth.ts";
import type { JobQueue } from "./lib/jobs.ts";
import type { Mailer } from "./lib/mailer.ts";
import type { RateLimiter } from "./lib/rate-limit.ts";
import type { FileStorage } from "./lib/storage.ts";
import type { Logger } from "./logger.ts";

export interface AppContext {
  env: ServerEnv;
  db: Database;
  logger: Logger;
  auth: Auth;
  ai: ProviderRegistry;
  embedder: Embedder;
  storage: FileStorage;
  mailer: Mailer;
  jobs: JobQueue;
  limiter: RateLimiter;
  /** The current time; tests replace it. */
  now: () => Date;
}

/** The UTC calendar date, used for daily caps and usage rows. */
export function utcDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}
