// Builds the AppContext from environment variables. Shared by the API, the worker and scripts.
import { createDb, type DbHandle } from "@support-desk/db";
import { parseEnv, type ServerEnv, serverEnvSchema } from "@support-desk/shared";
import { createEmbedder } from "./ai/embeddings.ts";
import { createProviderRegistry } from "./ai/index.ts";
import { createAuth } from "./auth.ts";
import type { AppContext } from "./context.ts";
import {
  createBackgroundQueue,
  createInlineQueue,
  type JobHandlers,
  type JobQueue,
} from "./lib/jobs.ts";
import { createConsoleMailer, createResendMailer } from "./lib/mailer.ts";
import { createMemoryRateLimiter } from "./lib/rate-limit.ts";
import { createLocalStorage, createS3Storage } from "./lib/storage.ts";
import { createLogger } from "./logger.ts";
import { resetDemo } from "./services/demo.ts";
import { ingestSource } from "./services/ingestion.ts";
import { deleteExpiredConversations } from "./services/retention.ts";
import { createJobQueue } from "./worker.ts";

export interface Bootstrapped {
  ctx: AppContext;
  handle: DbHandle;
  close: () => Promise<void>;
}

export interface BootstrapOptions {
  /** Run jobs immediately in the calling process (scripts), instead of queueing them. */
  inlineJobs?: boolean;
}

export async function bootstrap(
  source: Record<string, string | undefined> = process.env,
  options: BootstrapOptions = {},
): Promise<Bootstrapped> {
  const env: ServerEnv = parseEnv(serverEnvSchema, source);
  const logger = createLogger(env.LOG_LEVEL, env.NODE_ENV === "development");
  const handle = createDb(env.DATABASE_URL);
  // The in-process database is created on the spot, so bring it up to date first.
  if (handle.pglite) await handle.migrate();

  const storage =
    env.S3_BUCKET && env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
      ? createS3Storage({
          endpoint: env.S3_ENDPOINT,
          bucket: env.S3_BUCKET,
          accessKeyId: env.S3_ACCESS_KEY_ID,
          secretAccessKey: env.S3_SECRET_ACCESS_KEY,
        })
      : createLocalStorage(env.STORAGE_DIR);
  const mailer = env.RESEND_API_KEY
    ? createResendMailer(env.RESEND_API_KEY, env.EMAIL_FROM, logger)
    : createConsoleMailer();

  let stopQueue: () => Promise<void> = async () => {};
  let jobs: JobQueue;
  const ctx = {
    env,
    db: handle.db,
    logger,
    auth: createAuth({ db: handle.db, env, mailer, storage }),
    ai: createProviderRegistry(env),
    embedder: createEmbedder(env.EMBEDDING_MODEL),
    storage,
    mailer,
    limiter: createMemoryRateLimiter(),
    now: () => new Date(),
  } as Omit<AppContext, "jobs"> as AppContext;

  const handlers: JobHandlers = {
    "ingest-source": (data, meta) =>
      ingestSource(ctx, data, { finalAttempt: meta?.finalAttempt ?? true }),
    "retention-cleanup": async () => void (await deleteExpiredConversations(ctx)),
    "demo-reset": () => resetDemo(ctx),
  };

  if (options.inlineJobs) {
    jobs = createInlineQueue(() => handlers);
  } else if (handle.pglite || env.RUN_WORKER_IN_PROCESS) {
    const created = createBackgroundQueue(() => handlers, logger);
    jobs = created.queue;
    stopQueue = created.stop;
  } else {
    const created = await createJobQueue(handle, ctx);
    jobs = created.queue;
    stopQueue = created.stop;
  }
  ctx.jobs = jobs;

  return {
    ctx,
    handle,
    close: async () => {
      await stopQueue();
      await handle.close();
    },
  };
}
