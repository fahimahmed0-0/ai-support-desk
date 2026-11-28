// Talks to the public widget API (/public/v1). Inside the frame the base is "" (same
// origin). Answers arrive as Server-Sent Events over a POST, so they are read from fetch's
// body stream rather than with EventSource.
import type {
  ChatStreamEvent,
  ConversationStatus,
  MessageDto,
  WidgetConfigDto,
} from "@support-desk/shared";
import { ApiError, parseApiError, readEventStream } from "@support-desk/shared/stream";

export { ApiError };

async function fail(res: Response): Promise<never> {
  throw await parseApiError(res, "Something went wrong. Please try again.");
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
      await readEventStream(res.body, onEvent);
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
