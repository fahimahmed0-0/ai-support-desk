// The background worker as its own process (production): pnpm --filter @support-desk/api worker
import * as Sentry from "@sentry/node";
import { bootstrap } from "./bootstrap.ts";
import { startWorker } from "./worker.ts";

const { ctx, handle, close } = await bootstrap();
if (handle.pglite) {
  console.error(
    "With DATABASE_URL=pglite:… the worker runs inside the API process; start the API instead.",
  );
  process.exit(1);
}
if (ctx.env.SENTRY_DSN) Sentry.init({ dsn: ctx.env.SENTRY_DSN, environment: ctx.env.NODE_ENV });

const worker = await startWorker(ctx, handle);

async function shutdown() {
  await worker.stop();
  await close();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown());
process.on("SIGINT", () => void shutdown());
