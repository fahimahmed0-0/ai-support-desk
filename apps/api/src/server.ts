import * as Sentry from "@sentry/node";
import { createApp } from "./app.ts";
import { bootstrap } from "./bootstrap.ts";
import { startInProcessMaintenance } from "./worker.ts";

const { ctx, handle, close } = await bootstrap();
const { env, logger } = ctx;

if (env.SENTRY_DSN) Sentry.init({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV });

const inProcessJobs = !!(handle.pglite || env.RUN_WORKER_IN_PROCESS);

const server = createApp(
  ctx,
  env.SENTRY_DSN ? (err) => Sentry.captureException(err) : undefined,
).listen(env.PORT, () => {
  logger.info(
    {
      port: env.PORT,
      aiProvider: env.AI_PROVIDER,
      database: handle.pglite ? "pglite" : "postgres",
      jobs: inProcessJobs ? "in-process" : "pg-boss",
    },
    "API listening",
  );
});

// Start in-process seeding/recovery after binding PORT so health checks never block.
const worker = inProcessJobs ? startInProcessMaintenance(ctx) : undefined;

function shutdown(signal: string) {
  logger.info({ signal }, "shutting down");
  server.close(() => {
    void (async () => {
      await worker?.stop();
      await close();
      process.exit(0);
    })();
  });
  // Give open requests 10 seconds, then exit anyway.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
