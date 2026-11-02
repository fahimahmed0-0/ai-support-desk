// Fixed-window counters kept in memory. Enough for one API instance; with several
// instances behind a load balancer, move these counters to PostgreSQL.

export interface RateLimiter {
  /** Counts one hit for `key`. False when the key is over `limit` in this window. */
  hit(key: string, limit: number, windowMs: number): boolean;
}

export function createMemoryRateLimiter(now: () => number = Date.now): RateLimiter {
  const windows = new Map<string, { count: number; resetAt: number }>();
  let lastSweep = now();

  return {
    hit(key, limit, windowMs) {
      const t = now();
      if (t - lastSweep > 60_000) {
        for (const [k, w] of windows) if (w.resetAt <= t) windows.delete(k);
        lastSweep = t;
      }
      const current = windows.get(key);
      if (!current || current.resetAt <= t) {
        windows.set(key, { count: 1, resetAt: t + windowMs });
        return true;
      }
      current.count += 1;
      return current.count <= limit;
    },
  };
}
