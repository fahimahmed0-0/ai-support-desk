import {
  type ConversationDto,
  type ConversationStatus,
  type ConversationSummaryDto,
  LEAD_STATUSES,
  type LeadStatus,
  type Paged,
} from "@support-desk/shared";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Search } from "lucide-react";
import { type FormEvent, Fragment, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { ChatEvent, ChatMessage } from "../components/ChatMessage.tsx";
import { Badge, Button, ErrorText, Select, Spinner, Textarea } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { can, MANAGERS, useMe } from "../lib/me.ts";
import { cn, formatDateTime, formatRelative } from "../lib/utils.ts";

const TABS: Array<{ status: ConversationStatus | undefined; label: string }> = [
  { status: "waiting_human", label: "Needs a reply" },
  { status: "human", label: "You're chatting" },
  { status: "bot", label: "Bot handled" },
  { status: "closed", label: "Closed" },
  { status: undefined, label: "All" },
];

const STATUS_BADGE: Record<
  ConversationStatus,
  { color: "yellow" | "green" | "gray" | "teal"; label: string }
> = {
  waiting_human: { color: "yellow", label: "Waiting for you" },
  human: { color: "green", label: "With the team" },
  bot: { color: "teal", label: "Bot is answering" },
  closed: { color: "gray", label: "Closed" },
};

/** "Visitor from /cakes" when we know the page, else "Visitor". */
function visitorTitle(pageUrl: string | null): string {
  if (!pageUrl) return "Visitor";
  try {
    const path = new URL(pageUrl).pathname;
    return path && path !== "/" ? `Visitor from ${path}` : "Visitor from the home page";
  } catch {
    return "Visitor";
  }
}

/** "5 min", "3 h", "2 days": how long a chat has waited for a reply. */
function waitedFor(iso: string): string {
  const minutes = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
  const days = Math.floor(minutes / (24 * 60));
  return `${days} ${days === 1 ? "day" : "days"}`;
}

function ConversationList({
  status,
  activeId,
  filter,
}: {
  status: ConversationStatus | undefined;
  activeId?: string;
  filter: string;
}) {
  const query = useInfiniteQuery({
    queryKey: ["conversations", status],
    queryFn: ({ pageParam }) =>
      api<Paged<ConversationSummaryDto>>(
        `/conversations?limit=30${status ? `&status=${status}` : ""}${pageParam ? `&cursor=${pageParam}` : ""}`,
      ),
    initialPageParam: "",
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    refetchInterval: 10_000,
  });
  if (query.isLoading) return <Spinner />;
  if (query.error) return <ErrorText error={query.error} />;
  const needle = filter.trim().toLowerCase();
  const items = (query.data?.pages.flatMap((p) => p.items) ?? []).filter(
    (c) =>
      !needle ||
      [c.visitorId, c.lastMessage ?? "", c.pageUrl ?? ""].some((v) =>
        v.toLowerCase().includes(needle),
      ),
  );
  if (!items.length) {
    return (
      <p className="p-6 text-center text-sm text-gray-600">
        {needle ? "No chats match." : "No chats here right now."}
      </p>
    );
  }
  return (
    <ul className="divide-y divide-gray-100">
      {items.map((c) => (
        <li key={c.id}>
          <Link
            to={`/inbox/${c.id}`}
            aria-current={c.id === activeId ? "page" : undefined}
            className={cn(
              "flex gap-3 px-4 py-3 hover:bg-gray-50",
              c.id === activeId && "bg-teal-50 hover:bg-teal-50",
            )}
          >
            <div
              className="grid size-8 shrink-0 place-items-center rounded-full bg-gray-100 text-xs font-semibold text-gray-700"
              aria-hidden
            >
              V
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-2">
                <span className="truncate text-sm font-medium">{visitorTitle(c.pageUrl)}</span>
                <span className="shrink-0 text-xs text-gray-500">
                  {formatRelative(c.lastMessageAt)}
                </span>
              </div>
              <div className="mt-0.5 truncate text-sm text-gray-600">
                {c.lastMessage ?? "No messages"}
              </div>
              {c.status === "waiting_human" && (
                <div className="mt-1">
                  <Badge color="yellow">Waiting {waitedFor(c.lastMessageAt)}</Badge>
                </div>
              )}
            </div>
          </Link>
        </li>
      ))}
      {query.hasNextPage && (
        <li className="p-3">
          <Button variant="secondary" className="w-full" onClick={() => void query.fetchNextPage()}>
            Load more
          </Button>
        </li>
      )}
    </ul>
  );
}

function Details({ c }: { c: ConversationDto }) {
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const updateLead = useMutation({
    mutationFn: ({ id, status }: { id: string; status: LeadStatus }) =>
      api(`/leads/${id}`, { method: "PATCH", body: { status } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["conversation", c.id] }),
  });
  const forget = useMutation({
    mutationFn: () => api(`/visitors/${encodeURIComponent(c.visitorId)}`, { method: "DELETE" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["conversations"] });
      navigate("/inbox");
    },
  });
  const sources = [
    ...new Set(c.messages.flatMap((m) => m.citations.map((citation) => citation.title))),
  ];
  let page = c.pageUrl;
  try {
    if (page) page = new URL(page).pathname;
  } catch {
    // Keep the address as given.
  }

  return (
    <aside
      aria-label="Visitor details"
      className="hidden w-72 shrink-0 space-y-5 overflow-y-auto border-l border-gray-200 bg-white p-4 xl:block"
    >
      <section>
        <h2 className="text-xs font-semibold tracking-wide text-gray-600 uppercase">Visitor</h2>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-gray-600">ID</dt>
          <dd className="truncate font-mono text-xs leading-5" title={c.visitorId}>
            {c.visitorId}
          </dd>
          {page && (
            <>
              <dt className="text-gray-600">Page</dt>
              <dd className="truncate" title={c.pageUrl ?? ""}>
                {page}
              </dd>
            </>
          )}
          <dt className="text-gray-600">Started</dt>
          <dd>{formatDateTime(c.startedAt)}</dd>
          <dt className="text-gray-600">Chats</dt>
          <dd>{c.visitorChats === 1 ? "1 (first visit)" : c.visitorChats}</dd>
        </dl>
      </section>

      {c.leads.map((lead) => (
        <section key={lead.id} className="space-y-1 border-t border-gray-100 pt-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold tracking-wide text-gray-600 uppercase">Lead</h2>
            {lead.status === "new" && <Badge color="green">New</Badge>}
          </div>
          <div className="text-sm font-medium">{lead.name}</div>
          <div className="text-sm text-gray-700">
            {[lead.phone, lead.email, lead.preferredTime].filter(Boolean).join(" · ")}
          </div>
          {lead.note && <div className="text-sm text-gray-600">{lead.note}</div>}
          <label className="block pt-1 text-xs text-gray-600" htmlFor={`lead-${lead.id}`}>
            Status
          </label>
          <Select
            id={`lead-${lead.id}`}
            value={lead.status}
            onChange={(e) =>
              updateLead.mutate({ id: lead.id, status: e.target.value as LeadStatus })
            }
          >
            {LEAD_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
          </Select>
        </section>
      ))}

      {sources.length > 0 && (
        <section className="border-t border-gray-100 pt-4">
          <h2 className="text-xs font-semibold tracking-wide text-gray-600 uppercase">
            Answered from
          </h2>
          <ul className="mt-2 space-y-1 text-sm">
            {sources.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
      )}

      {can(me?.role, MANAGERS) && (
        <section className="border-t border-gray-100 pt-4">
          <button
            className="text-sm text-red-700 underline hover:text-red-800"
            onClick={() => {
              if (
                window.confirm(
                  "Delete every chat and lead from this visitor? This cannot be undone.",
                )
              )
                forget.mutate();
            }}
          >
            Delete this visitor's data…
          </button>
        </section>
      )}
      <ErrorText error={updateLead.error ?? forget.error} />
    </aside>
  );
}

function ConversationView({ id }: { id: string }) {
  const queryClient = useQueryClient();
  const [reply, setReply] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const conversation = useQuery({
    queryKey: ["conversation", id],
    queryFn: () => api<ConversationDto>(`/conversations/${id}`),
    refetchInterval: 4000,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["conversations"] });
  const send = useMutation({
    mutationFn: (message: string) =>
      api(`/conversations/${id}/messages`, { method: "POST", body: { message } }),
    onSuccess: async () => {
      setReply("");
      await conversation.refetch();
      await refresh();
    },
  });
  const setStatus = useMutation({
    mutationFn: (action: "close" | "return-to-bot") =>
      api(`/conversations/${id}/${action}`, { method: "POST" }),
    onSuccess: async () => {
      await conversation.refetch();
      await refresh();
    },
  });

  useEffect(() => {
    bottom.current?.scrollIntoView();
  }, [conversation.data?.messages.length]);

  if (conversation.isLoading) return <Spinner />;
  if (conversation.error) return <ErrorText error={conversation.error} />;
  const c = conversation.data!;

  function submit(e: FormEvent) {
    e.preventDefault();
    if (!reply.trim() || send.isPending) return;
    send.mutate(reply.trim());
  }

  // Leads appear in the chat at the moment they were saved.
  const timeline = c.messages.map((m, i) => ({
    message: m,
    leads: c.leads.filter(
      (l) =>
        l.createdAt >= m.createdAt &&
        (i === c.messages.length - 1 || l.createdAt < c.messages[i + 1]!.createdAt),
    ),
  }));

  return (
    <div className="flex min-w-0 flex-1">
      <div className="flex min-w-0 flex-1 flex-col bg-gray-50">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 bg-white px-5 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Link
              to="/inbox"
              className="rounded p-1 hover:bg-gray-100 lg:hidden"
              aria-label="Back to chats"
            >
              <ArrowLeft className="size-4" aria-hidden />
            </Link>
            <div className="min-w-0">
              <div className="truncate font-semibold">
                {c.leads[0]?.name ?? visitorTitle(c.pageUrl)}
              </div>
              <div className="truncate text-xs text-gray-600">
                Started {formatDateTime(c.startedAt)}
                {c.pageUrl ? ` on ${c.pageUrl}` : ""}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="whitespace-nowrap">
              <Badge color={STATUS_BADGE[c.status].color}>{STATUS_BADGE[c.status].label}</Badge>
            </span>
            {c.status !== "bot" && c.status !== "closed" && (
              <Button
                variant="secondary"
                className="px-2.5 py-1.5 text-xs whitespace-nowrap"
                title="The bot answers this customer again"
                onClick={() => setStatus.mutate("return-to-bot")}
              >
                Let the bot answer
              </Button>
            )}
            {c.status !== "closed" && (
              <Button
                variant="secondary"
                className="px-2.5 py-1.5 text-xs whitespace-nowrap"
                onClick={() => setStatus.mutate("close")}
              >
                Close chat
              </Button>
            )}
          </div>
        </header>
        <div
          role="log"
          aria-label="Chat messages"
          className="flex-1 space-y-4 overflow-y-auto px-5 py-4"
        >
          {timeline.map(({ message, leads }) => (
            <Fragment key={message.id}>
              <ChatMessage message={message} />
              {message.answerStatus === "handed_off" && message.role === "bot" && (
                <ChatEvent>Handed to the team · staff emailed</ChatEvent>
              )}
              {leads.map((lead) => (
                <ChatEvent key={lead.id}>Lead saved: {lead.name} · owner emailed</ChatEvent>
              ))}
            </Fragment>
          ))}
          {c.rating !== null && (
            <ChatEvent>
              Visitor rated the chat {c.rating === 1 ? "helpful" : "not helpful"}
            </ChatEvent>
          )}
          <div ref={bottom} />
        </div>
        <form className="border-t border-gray-200 bg-white px-5 py-3" onSubmit={submit}>
          <label htmlFor="reply" className="mb-1 block text-xs text-gray-600">
            {c.status === "bot"
              ? "Replying takes the chat over from the assistant. The visitor sees you as “Team”."
              : "Reply · the visitor sees it as “Team”"}
          </label>
          <div className="flex gap-2">
            <Textarea
              id="reply"
              rows={2}
              placeholder="Write a reply…"
              value={reply}
              maxLength={4000}
              onChange={(e) => setReply(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) submit(e);
              }}
            />
            <Button type="submit" loading={send.isPending} disabled={!reply.trim()}>
              Send
            </Button>
          </div>
          <div className="mt-1 text-xs text-gray-500">
            Enter to send · Shift + Enter for a new line
          </div>
          <ErrorText error={send.error ?? setStatus.error} />
        </form>
      </div>
      <Details c={c} />
    </div>
  );
}

export function Inbox() {
  const { id } = useParams();
  const [tab, setTab] = useState(0);
  const [filter, setFilter] = useState("");
  return (
    <div className="flex h-full">
      <section
        aria-label="Conversations"
        className={cn(
          "w-full shrink-0 flex-col border-r border-gray-200 bg-white lg:flex lg:w-[340px]",
          id ? "hidden" : "flex",
        )}
      >
        <div className="space-y-3 border-b border-gray-200 p-4">
          <h1 className="text-lg font-semibold">Chats</h1>
          <label className="relative block">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-gray-400"
              aria-hidden
            />
            <input
              aria-label="Filter chats"
              placeholder="Filter these chats"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              className="w-full rounded-md border border-gray-300 py-2 pr-3 pl-8 text-sm focus:border-teal-600 focus:ring-2 focus:ring-teal-600/20 focus:outline-none"
            />
          </label>
          <div role="tablist" aria-label="Filter chats by status" className="flex flex-wrap gap-1">
            {TABS.map((t, i) => (
              <button
                key={t.label}
                role="tab"
                aria-selected={i === tab}
                className={cn(
                  "rounded-full px-2.5 py-1 text-xs font-medium",
                  i === tab ? "bg-teal-700 text-white" : "text-gray-700 hover:bg-gray-100",
                )}
                onClick={() => setTab(i)}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <ConversationList status={TABS[tab]!.status} activeId={id} filter={filter} />
        </div>
      </section>
      {id ? (
        <ConversationView key={id} id={id} />
      ) : (
        <div className="hidden flex-1 place-items-center bg-gray-50 text-sm text-gray-600 lg:grid">
          Pick a chat to read it and reply.
        </div>
      )}
    </div>
  );
}
