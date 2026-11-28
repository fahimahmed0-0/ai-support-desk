import type { Logger } from "../logger.ts";

export const JOB_NAMES = ["ingest-source", "retention-cleanup", "demo-reset"] as const;
export type JobName = (typeof JOB_NAMES)[number];

export interface JobData {
  "ingest-source": { orgId: string; sourceId: string };
  "retention-cleanup": Record<string, never>;
  "demo-reset": Record<string, never>;
}

export interface JobQueue {
  send<N extends JobName>(name: N, data: JobData[N]): Promise<void>;
}

export type JobHandlers = {
  [N in JobName]: (data: JobData[N], meta?: { finalAttempt: boolean }) => Promise<void>;
};

/** Runs each job straight away, in the same call. Used by tests. */
export function createInlineQueue(getHandlers: () => JobHandlers): JobQueue {
  return {
    async send(name, data) {
      await getHandlers()[name](data, { finalAttempt: true });
    },
  };
}

const RETRY_DELAYS_MS = [1_000, 3_000] as const;

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms).unref());
}

/**
 * Runs jobs asynchronously in-process without polling PostgreSQL, so serverless databases
 * (such as Neon) can auto-suspend when idle.
 */
export function createBackgroundQueue(
  getHandlers: () => JobHandlers,
  logger: Logger,
): { queue: JobQueue; stop: () => Promise<void> } {
  const inFlight = new Set<Promise<void>>();
  let stopped = false;

  async function runWithRetries<N extends JobName>(name: N, data: JobData[N]): Promise<void> {
    const maxAttempts = name === "ingest-source" ? RETRY_DELAYS_MS.length + 1 : 1;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await getHandlers()[name](data, { finalAttempt: attempt >= maxAttempts });
        return;
      } catch (err) {
        if (attempt >= maxAttempts || stopped) {
          logger.error({ err, job: name, attempt }, "background job failed");
          return;
        }
        logger.warn({ err, job: name, attempt }, "background job failed, retrying");
        await wait(RETRY_DELAYS_MS[attempt - 1]!);
      }
    }
  }

  return {
    queue: {
      async send(name, data) {
        if (stopped) return;
        const task = runWithRetries(name, data).finally(() => inFlight.delete(task));
        inFlight.add(task);
      },
    },
    async stop() {
      stopped = true;
      await Promise.allSettled([...inFlight]);
    },
  };
}
