// Background jobs (pg-boss, stored in PostgreSQL): reading uploads, the nightly retention
// cleanup and the nightly demo reset. Runs as its own process, or inside the API in pglite mode.
import type { DbHandle } from "@support-desk/db";
import { fromPglite, PgBoss } from "pg-boss";
import type { AppContext } from "./context.ts";
import { JOB_NAMES, type JobData, type JobName, type JobQueue } from "./lib/jobs.ts";
import { hasDemoBusinesses, resetDemo } from "./services/demo.ts";
import { ingestSource } from "./services/ingestion.ts";
import { deleteExpiredConversations } from "./services/retention.ts";

const RETRY_LIMIT = 3;

function newBoss(handle: DbHandle, role: "worker" | "sender"): PgBoss {
  const common = role === "sender" ? { supervise: false, schedule: false } : {};
  if (handle.pglite) return new PgBoss({ db: fromPglite(handle.pglite), ...common });
  return new PgBoss({ connectionString: handle.connectionString!, max: 4, ...common });
}

async function createQueues(boss: PgBoss): Promise<void> {
  for (const name of JOB_NAMES) {
    await boss.createQueue(name, {
      // 3 retries with growing waits (10 s, 20 s, 40 s…), and 5 minutes per attempt.
      retryLimit: RETRY_LIMIT,
      retryDelay: 10,
      retryBackoff: true,
      expireInSeconds: 300,
    });
  }
}

/** The API side: puts jobs on the queue for the worker. */
export async function createJobQueue(handle: DbHandle, ctx: Pick<AppContext, "logger">) {
  const boss = newBoss(handle, "sender");
  boss.on("error", (err) => ctx.logger.error({ err }, "job queue error"));
  await boss.start();
  await createQueues(boss);
  const queue: JobQueue = {
    async send<N extends JobName>(name: N, data: JobData[N]) {
      await boss.send(name, data);
    },
  };
  return { queue, stop: () => boss.stop() };
}

export async function startWorker(ctx: AppContext, handle: DbHandle) {
  const boss = newBoss(handle, "worker");
  boss.on("error", (err) => ctx.logger.error({ err }, "worker error"));
  await boss.start();
  await createQueues(boss);

  await boss.work<JobData["ingest-source"]>("ingest-source", async ([job]) => {
    if (!job) return;
    await ingestSource(ctx, job.data, { finalAttempt: job.retryCount >= RETRY_LIMIT });
  });
  await boss.work("retention-cleanup", async () => {
    await deleteExpiredConversations(ctx);
  });
  await boss.work("demo-reset", async () => {
    await resetDemo(ctx);
  });
  // Times are UTC.
  await boss.schedule("retention-cleanup", "15 3 * * *");
  await boss.schedule("demo-reset", "30 3 * * *");
  if (ctx.env.DEMO_SEED_ON_START && !(await hasDemoBusinesses(ctx))) {
    await boss.send("demo-reset", {});
  }

  ctx.logger.info("worker started");
  return { stop: () => boss.stop() };
}
