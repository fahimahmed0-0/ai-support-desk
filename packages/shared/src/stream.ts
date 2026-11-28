import type { ChatStreamEvent, MessageDto } from "./api.ts";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export async function parseApiError(res: Response, fallback: string): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      error?: { code: string; message: string };
      message?: string;
    };
    if (body.error) return new ApiError(res.status, body.error.code, body.error.message);
    if (body.message) return new ApiError(res.status, "error", body.message);
  } catch {
    // Not JSON.
  }
  return new ApiError(res.status, "error", fallback);
}

/** Reads Server-Sent Events (`data: <json>\n\n`) from a fetch response body stream. */
export async function readEventStream(
  body: ReadableStream<Uint8Array>,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const block = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 2);
      if (block.startsWith("data:")) onEvent(JSON.parse(block.slice(5)) as ChatStreamEvent);
    }
  }
}

export type StreamMessage = MessageDto & { streaming?: boolean };

/** Applies one streamed chat event to the visible message list. */
export function applyChatStreamEvent(
  messages: StreamMessage[],
  event: ChatStreamEvent,
  pendingId: string,
): StreamMessage[] {
  switch (event.type) {
    case "visitor_message":
      return [
        ...messages,
        event.message,
        {
          id: pendingId,
          role: "bot",
          content: "",
          citations: [],
          answerStatus: null,
          incomplete: false,
          rating: null,
          createdAt: event.message.createdAt,
          streaming: true,
        },
      ];
    case "token":
      return messages.map((m) =>
        m.id === pendingId ? { ...m, content: m.content + event.text } : m,
      );
    case "done":
      return event.message
        ? messages.map((m) => (m.id === pendingId ? event.message! : m))
        : messages.filter((m) => m.id !== pendingId);
    case "error":
      return messages.filter((m) => !(m.id === pendingId && !m.content));
  }
}
