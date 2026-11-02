// Talks to the public widget API (/public/v1). Inside the frame the base is "" (same
// origin). Answers arrive as Server-Sent Events over a POST, so they are read from fetch's
// body stream rather than with EventSource.
import type {
  ChatStreamEvent,
  ConversationStatus,
  MessageDto,
  WidgetConfigDto,
} from "@support-desk/shared";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function fail(res: Response): Promise<never> {
  let code = "error";
  let message = "Something went wrong. Please try again.";
  try {
    const body = (await res.json()) as { error?: { code: string; message: string } };
    if (body.error) ({ code, message } = body.error);
  } catch {
    // Not JSON: keep the generic message.
  }
  throw new ApiError(res.status, code, message);
}

export interface Session {
  conversationId: string;
  token: string;
}

export function createClient(apiUrl: string, publicKey: string, fetchFn: typeof fetch = fetch) {
  const base = apiUrl.replace(/\/$/, "");
  const auth = (s: Session) => ({ Authorization: `Bearer ${s.token}` });
  const conversation = (s: Session) => `${base}/public/v1/conversations/${s.conversationId}`;
  const postJson = async (session: Session, path: string, body: unknown) => {
    const res = await fetchFn(`${conversation(session)}${path}`, {
      method: "POST",
      headers: { ...auth(session), "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? res : fail(res);
  };

  return {
    async config(): Promise<WidgetConfigDto> {
      const res = await fetchFn(`${base}/public/v1/bots/${publicKey}/config`);
      return res.ok ? res.json() : fail(res);
    },

    async start(
      visitorId: string,
      pageUrl: string | undefined,
      turnstileToken?: string,
    ): Promise<Session> {
      const res = await fetchFn(`${base}/public/v1/bots/${publicKey}/conversations`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ visitorId, pageUrl, turnstileToken }),
      });
      return res.ok ? res.json() : fail(res);
    },

    async messages(
      session: Session,
      after?: string,
    ): Promise<{ status: ConversationStatus; messages: MessageDto[] }> {
      const query = after ? `?after=${encodeURIComponent(after)}` : "";
      const res = await fetchFn(`${conversation(session)}/messages${query}`, {
        headers: auth(session),
      });
      return res.ok ? res.json() : fail(res);
    },

    async send(
      session: Session,
      message: string,
      onEvent: (event: ChatStreamEvent) => void,
    ): Promise<void> {
      const res = await postJson(session, "/messages", { message });
      if (!res.body) return;
      const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += value;
        let end: number;
        while ((end = buffer.indexOf("\n\n")) !== -1) {
          const block = buffer.slice(0, end).trim();
          buffer = buffer.slice(end + 2);
          if (block.startsWith("data:")) onEvent(JSON.parse(block.slice(5)) as ChatStreamEvent);
        }
      }
    },

    async handoff(session: Session): Promise<{ status: ConversationStatus; message: MessageDto }> {
      const res = await fetchFn(`${conversation(session)}/handoff`, {
        method: "POST",
        headers: auth(session),
      });
      return res.ok ? res.json() : fail(res);
    },

    /** Thumbs up or down on one answer. */
    async rateAnswer(session: Session, messageId: string, rating: 1 | -1): Promise<void> {
      await postJson(session, `/messages/${messageId}/rating`, { rating });
    },

    /** Leaves an email for the team (offered when they are offline). */
    async contact(session: Session, email: string): Promise<void> {
      await postJson(session, "/contact", { email });
    },
  };
}

export type WidgetClient = ReturnType<typeof createClient>;
