import type { Response } from "express";
import type { AppContext } from "../context.ts";
import { startEventStream } from "../lib/sse.ts";
import { type HandleMessageArgs, handleMessage } from "../services/chat.ts";

/** Streams one answer as Server-Sent Events. A closed tab stops the AI call. */
export async function streamAnswer(
  ctx: AppContext,
  res: Response,
  args: Omit<HandleMessageArgs, "signal">,
): Promise<void> {
  const write = startEventStream(res);
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  try {
    for await (const event of handleMessage(ctx, { ...args, signal: controller.signal }))
      write(event);
  } catch (error) {
    ctx.logger.error({ err: error, conversationId: args.conversation.id }, "chat failed");
    write({
      type: "error",
      code: "internal_error",
      message: "Something went wrong. Please try again.",
    });
  }
  res.end();
}
