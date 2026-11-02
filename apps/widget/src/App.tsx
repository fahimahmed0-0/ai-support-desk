import type { ConversationStatus, MessageDto, WidgetConfigDto } from "@support-desk/shared";
// The constants entry has no zod, which keeps frame.js small.
import { MAX_QUESTION_CHARS, WAITING_POLL_MS } from "@support-desk/shared/constants";
import { useEffect, useRef, useState } from "preact/hooks";
import { ApiError, type Session, type WidgetClient } from "./api.ts";
import { MessageText } from "./MessageText.tsx";
import {
  dismissGreeting,
  greetingDismissed,
  saveSession,
  savedSession,
  visitorId,
} from "./storage.ts";
import { turnstileToken } from "./turnstile.ts";

/** What the website's loader needs to size the frame. */
export interface Layout {
  open: boolean;
  width: number;
  height: number;
}

interface Props {
  client: WidgetClient;
  publicKey: string;
  /** The website page the chat is on, once the loader has said. */
  pageUrl: () => string | undefined;
  mobile?: boolean;
  onLayout?: (layout: Layout) => void;
}

type Shown = MessageDto & { streaming?: boolean };

const Icon = ({ d, size = 18 }: { d: string; size?: number }) => (
  <svg
    viewBox="0 0 24 24"
    width={size}
    height={size}
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d={d} />
  </svg>
);
const CHAT = "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z";
const SEND = "M5 12h14M13 6l6 6-6 6";
const CLOSE = "M18 6 6 18M6 6l12 12";
const PERSON = "M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10z";

export function App({ client, publicKey, pageUrl, mobile = false, onLayout }: Props) {
  const [config, setConfig] = useState<WidgetConfigDto | null>(null);
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Shown[]>([]);
  const [status, setStatus] = useState<ConversationStatus>("bot");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestHuman, setSuggestHuman] = useState(false);
  const [showGreeting, setShowGreeting] = useState(
    !greetingDismissed() && !savedSession(publicKey),
  );
  const [ratings, setRatings] = useState<Record<string, 1 | -1>>({});
  const [email, setEmail] = useState("");
  const [contactSent, setContactSent] = useState(false);
  const session = useRef<Session | null>(savedSession(publicKey));
  const listRef = useRef<HTMLDivElement>(null);
  const closedRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const checkRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  useEffect(() => {
    client.config().then(setConfig, () => setConfig(null));
  }, [client]);

  // Tell the loader how big the frame must be: the bubble area when closed, the panel when open.
  useEffect(() => {
    if (!config || !onLayout) return;
    if (open) {
      onLayout({ open: true, width: 0, height: 0 });
      return;
    }
    const element = closedRef.current;
    if (!element) return;
    const report = () =>
      onLayout({
        open: false,
        width: Math.ceil(element.offsetWidth),
        height: Math.ceil(element.offsetHeight),
      });
    report();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(report);
    observer.observe(element);
    return () => observer.disconnect();
  }, [config, open, showGreeting]);

  // Move focus into the chat when it opens, and back to the bubble when it closes.
  useEffect(() => {
    if (open) inputRef.current?.focus();
    else if (wasOpen.current) launcherRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  // Reopen an earlier chat from this browser.
  useEffect(() => {
    if (!open || !session.current || messages.length) return;
    client.messages(session.current).then(
      (res) => {
        setMessages(res.messages);
        setStatus(res.status);
        setRatings(
          Object.fromEntries(
            res.messages.filter((m) => m.rating).map((m) => [m.id, m.rating as 1 | -1]),
          ),
        );
      },
      () => {
        session.current = null;
        saveSession(publicKey, null);
      },
    );
  }, [open]);

  // While a person handles the chat, check for their replies every 4 seconds.
  useEffect(() => {
    if (!open || !session.current || (status !== "waiting_human" && status !== "human")) return;
    const timer = setInterval(async () => {
      const last = messages.at(-1)?.createdAt;
      try {
        const res = await client.messages(session.current!, last);
        setStatus(res.status);
        if (res.messages.length) {
          setMessages((m) => [...m, ...res.messages.filter((n) => !m.some((x) => x.id === n.id))]);
        }
      } catch {
        // Try again on the next tick.
      }
    }, WAITING_POLL_MS);
    return () => clearInterval(timer);
  }, [open, status, messages]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open, status]);

  async function ensureSession(): Promise<Session> {
    if (session.current) return session.current;
    const token =
      config?.turnstileSiteKey && checkRef.current
        ? await turnstileToken(config.turnstileSiteKey, checkRef.current)
        : undefined;
    session.current = await client.start(visitorId(), pageUrl(), token);
    saveSession(publicKey, session.current);
    return session.current;
  }

  function failed(err: unknown, fallback: string) {
    if (err instanceof ApiError && err.status === 401) {
      session.current = null;
      saveSession(publicKey, null);
    }
    setError(err instanceof ApiError ? err.message : fallback);
  }

  async function ask(text: string) {
    if (!text || busy) return;
    setBusy(true);
    setError(null);
    setDraft("");
    const pendingId = `pending-${Date.now()}`;
    try {
      const s = await ensureSession();
      await client.send(s, text, (e) => {
        if (e.type === "visitor_message") {
          setMessages((m) => [
            ...m,
            e.message,
            {
              id: pendingId,
              role: "bot",
              content: "",
              citations: [],
              answerStatus: null,
              incomplete: false,
              rating: null,
              createdAt: e.message.createdAt,
              streaming: true,
            },
          ]);
        } else if (e.type === "token") {
          setMessages((m) =>
            m.map((x) => (x.id === pendingId ? { ...x, content: x.content + e.text } : x)),
          );
        } else if (e.type === "done") {
          setStatus(e.conversationStatus);
          setSuggestHuman(e.suggestHuman);
          setMessages((m) =>
            e.message
              ? m.map((x) => (x.id === pendingId ? e.message! : x))
              : m.filter((x) => x.id !== pendingId),
          );
        } else if (e.type === "error") {
          setError(e.message);
          setMessages((m) => m.filter((x) => !(x.id === pendingId && !x.content)));
        }
      });
    } catch (err) {
      failed(err, "We couldn't reach the chat. Please check your connection.");
      setDraft(text);
    } finally {
      setBusy(false);
    }
  }

  async function handoff() {
    setError(null);
    try {
      const s = await ensureSession();
      const res = await client.handoff(s);
      setStatus(res.status);
      setSuggestHuman(false);
      setMessages((m) => [...m, res.message]);
    } catch (err) {
      failed(err, "We couldn't reach the team. Please try again.");
    }
  }

  async function rate(messageId: string, value: 1 | -1) {
    if (!session.current) return;
    const previous = ratings[messageId];
    setRatings((r) => ({ ...r, [messageId]: value }));
    await client.rateAnswer(session.current, messageId, value).catch(() =>
      setRatings((r) => {
        const next = { ...r };
        if (previous) next[messageId] = previous;
        else delete next[messageId];
        return next;
      }),
    );
  }

  async function leaveEmail(event: Event) {
    event.preventDefault();
    if (!email.trim()) return;
    setError(null);
    try {
      await client.contact(await ensureSession(), email.trim());
      setContactSent(true);
    } catch (err) {
      failed(err, "We couldn't send your email. Please try again.");
    }
  }

  function openChat() {
    setShowGreeting(false);
    setOpen(true);
  }

  if (!config) return null;
  const brand = {
    "--sd-brand": config.brandColor,
    "--sd-on-brand": config.brandTextColor,
  } as Record<string, string>;
  const withPerson = status === "waiting_human" || status === "human";
  const lastAnswerId = [...messages].reverse().find((m) => m.role === "bot")?.id;
  const offline = !config.isOpenNow;

  if (!open) {
    return (
      <div class="sd-closed" ref={closedRef} style={brand}>
        {showGreeting && (
          <div class="sd-greeting">
            <button class="sd-greeting-text" onClick={openChat}>
              {config.welcomeMessage}
            </button>
            <button
              class="sd-icon-button sd-greeting-close"
              aria-label="Dismiss greeting"
              onClick={() => {
                dismissGreeting();
                setShowGreeting(false);
              }}
            >
              <Icon d={CLOSE} size={16} />
            </button>
          </div>
        )}
        <button class="sd-launcher" ref={launcherRef} onClick={openChat}>
          <Icon d={CHAT} />
          {config.launcherLabel}
        </button>
      </div>
    );
  }

  return (
    <div
      class={`sd-panel${mobile ? " sd-mobile" : ""}`}
      style={brand}
      role="dialog"
      aria-label={config.name}
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
      }}
    >
      <header class="sd-header">
        <div class="sd-avatar" aria-hidden="true">
          {config.name.trim().charAt(0).toUpperCase()}
        </div>
        <div class="sd-heading">
          <div class="sd-title">{config.name}</div>
          <div class="sd-subtitle">
            <span class={`sd-dot${offline ? " sd-dot-off" : ""}`} aria-hidden="true" />
            {offline ? "Our team is away right now" : "AI helper · replies right away"}
          </div>
        </div>
        <button class="sd-icon-button" aria-label="Close chat" onClick={() => setOpen(false)}>
          <Icon d={CLOSE} size={22} />
        </button>
      </header>

      <div class="sd-messages" ref={listRef} role="log" aria-label="Messages" aria-live="polite">
        <p class="sd-notice">
          You're chatting with an AI helper. Chats are kept for {config.retentionDays} days.
        </p>
        <div class="sd-msg sd-bot">{config.welcomeMessage}</div>
        {messages.length === 0 && config.starterQuestions.length > 0 && (
          <div class="sd-starters">
            <div class="sd-hint">Tap a question, or type your own below</div>
            {config.starterQuestions.map((q) => (
              <button key={q} class="sd-chip" disabled={busy} onClick={() => ask(q)}>
                {q}
              </button>
            ))}
          </div>
        )}
        {messages.map((m) => {
          // Only the newest answer asks for feedback, so the chat stays uncluttered.
          const rateable =
            m.id === lastAnswerId &&
            !m.streaming &&
            m.answerStatus === "answered" &&
            !m.incomplete &&
            !withPerson;
          const titles = m.streaming ? [] : [...new Set(m.citations.map((c) => c.title))];
          return (
            <div key={m.id} class={`sd-turn sd-turn-${m.role}`}>
              {m.streaming && !m.content ? (
                <div class="sd-msg sd-bot sd-typing" aria-label="The assistant is typing">
                  <i />
                  <i />
                  <i />
                </div>
              ) : (
                <div class={`sd-msg sd-${m.role}`}>
                  {m.role === "agent" && <div class="sd-from">From the team</div>}
                  <MessageText text={m.content} />
                </div>
              )}
              {titles.length > 0 && (
                <div class="sd-source">
                  From:{" "}
                  {titles.map((title, i) => (
                    <span key={title}>
                      {i > 0 && ", "}
                      <strong>{title}</strong>
                    </span>
                  ))}
                </div>
              )}
              {rateable &&
                (ratings[m.id] ? (
                  <div class="sd-feedback" role="status">
                    Thanks for telling us!
                  </div>
                ) : (
                  <div class="sd-feedback">
                    Was this helpful?
                    <button
                      class="sd-small-button"
                      aria-label="Yes, helpful"
                      onClick={() => rate(m.id, 1)}
                    >
                      Yes
                    </button>
                    <button
                      class="sd-small-button"
                      aria-label="No, not helpful"
                      onClick={() => rate(m.id, -1)}
                    >
                      No
                    </button>
                  </div>
                ))}
            </div>
          );
        })}

        {withPerson && offline && !contactSent && (
          <form class="sd-card" onSubmit={leaveEmail}>
            <div class="sd-card-title">Our team is away right now</div>
            <div class="sd-card-text">
              Leave your email and they'll write back to you
              {config.hoursText ? ` (open ${config.hoursText})` : ""}.
            </div>
            <label class="sd-label" for="sd-email">
              Your email
            </label>
            <input
              id="sd-email"
              class="sd-input"
              type="email"
              required
              maxLength={320}
              autocomplete="email"
              placeholder="name@example.com"
              value={email}
              onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
            />
            <button class="sd-primary" type="submit">
              Send my email
            </button>
          </form>
        )}
        {contactSent && (
          <div class="sd-pill" role="status">
            Thanks! The team will email you.
          </div>
        )}
        {withPerson && (
          <div class="sd-pill" role="status">
            {status === "human"
              ? "You're chatting with the team"
              : "Waiting for the team. They'll reply here."}
          </div>
        )}
      </div>

      {error && (
        <div class="sd-error" role="alert">
          {error}
        </div>
      )}
      {config.turnstileSiteKey && <div class="sd-check" ref={checkRef} />}

      <form
        class="sd-form"
        onSubmit={(e) => {
          e.preventDefault();
          void ask(draft.trim());
        }}
      >
        <textarea
          ref={inputRef}
          value={draft}
          maxLength={MAX_QUESTION_CHARS}
          rows={1}
          placeholder={withPerson ? "Write a message to the team…" : "Type your question here…"}
          aria-label="Your message"
          onInput={(e) => setDraft((e.target as HTMLTextAreaElement).value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void ask(draft.trim());
            }
          }}
        />
        <button type="submit" class="sd-send" disabled={busy || !draft.trim()} aria-label="Send">
          Send
          <Icon d={SEND} size={16} />
        </button>
      </form>
      {!withPerson && (
        <div class="sd-footer">
          <button class={`sd-human${suggestHuman ? " sd-human-strong" : ""}`} onClick={handoff}>
            <Icon d={PERSON} size={16} />
            Talk to a person
          </button>
        </div>
      )}
    </div>
  );
}
