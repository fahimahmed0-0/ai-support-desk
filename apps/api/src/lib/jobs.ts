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

export type JobHandlers = { [N in JobName]: (data: JobData[N]) => Promise<void> };

/** Runs each job straight away, in the same call. Used by tests. */
export function createInlineQueue(getHandlers: () => JobHandlers): JobQueue {
  return {
    async send(name, data) {
      await getHandlers()[name](data);
    },
  };
}
