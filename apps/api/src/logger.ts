import { pino } from "pino";

export type Logger = pino.Logger;

export function createLogger(level: string, pretty: boolean): Logger {
  return pino({
    level,
    // Never log secrets or visitor contact details.
    redact: ["req.headers.authorization", "req.headers.cookie", "*.apiKey", "*.password"],
    ...(pretty ? { transport: { target: "pino-pretty" } } : {}),
  });
}
