import type { ChatStreamEvent } from "@support-desk/shared";
import type { Response } from "express";

/** Starts a Server-Sent Events response and returns a writer for chat events. */
export function startEventStream(res: Response): (event: ChatStreamEvent) => void {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  // Stops proxies such as nginx from buffering the stream.
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();
  return (event) => {
    res.write(`data: ${JSON.stringify(event)}\n\n`);
  };
}
