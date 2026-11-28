import { applyChatStreamEvent, type StreamMessage } from "@support-desk/shared/stream";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { ChatMessage } from "../components/ChatMessage.tsx";
import { Button, Card, Empty, ErrorText, PageHeader, Textarea } from "../components/ui.tsx";
import { streamPost } from "../lib/api.ts";

export function TestChat() {
  const [messages, setMessages] = useState<StreamMessage[]>([]);
  const [conversationId, setConversationId] = useState<string>();
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottom.current?.scrollIntoView();
  }, [messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setDraft("");
    const pendingId = `pending-${Date.now()}`;
    try {
      const headers = await streamPost("/test-chat", { message: text, conversationId }, (event) => {
        if (event.type === "error") setError(new Error(event.message));
        setMessages((m) => applyChatStreamEvent(m, event, pendingId));
      });
      setConversationId(headers.get("X-Conversation-Id") ?? conversationId);
    } catch (err) {
      setError(err);
      setDraft(text);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Try your bot"
        description="Ask what your customers would ask, to check the answers. These test chats are not saved with your real chats."
        actions={
          <Button
            variant="secondary"
            onClick={() => {
              setMessages([]);
              setConversationId(undefined);
            }}
          >
            New chat
          </Button>
        }
      />
      <Card className="flex h-[calc(100vh-12rem)] flex-col">
        <div className="flex-1 space-y-3 overflow-y-auto">
          {messages.length === 0 && (
            <Empty>Try “What are your opening hours?” or “Can someone call me back?”</Empty>
          )}
          {messages.map((m) => (
            <ChatMessage key={m.id} message={m} streaming={m.id.startsWith("pending-")} />
          ))}
          <div ref={bottom} />
        </div>
        <ErrorText error={error} />
        <form className="mt-3 flex gap-2" onSubmit={(e) => void send(e)}>
          <Textarea
            rows={2}
            maxLength={1000}
            aria-label="Test question"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) void send(e);
            }}
          />
          <Button type="submit" loading={busy} disabled={!draft.trim()}>
            Send
          </Button>
        </form>
      </Card>
    </>
  );
}
