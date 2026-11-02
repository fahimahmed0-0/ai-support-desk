import type { OverviewDto } from "@support-desk/shared";
import { useQuery } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { Link } from "react-router";
import { ErrorText, Spinner } from "../components/ui.tsx";
import { api } from "../lib/api.ts";
import { can, MANAGERS, useMe } from "../lib/me.ts";
import { cn } from "../lib/utils.ts";

function greeting(now = new Date()): string {
  const hour = now.getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function Stat({ title, value, note }: { title: string; value: string; note: string }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white p-4">
      <h2 className="text-sm text-gray-600">{title}</h2>
      <div className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-1 text-xs text-gray-600">{note}</div>
    </section>
  );
}

interface Attention {
  tone: "amber" | "red" | "gray";
  title: string;
  detail: string;
  action?: { label: string; to: string };
}

function attentionItems(o: OverviewDto, manager: boolean): Attention[] {
  const items: Attention[] = [];
  if (o.waiting.count > 0) {
    items.push({
      tone: "amber",
      title: `${o.waiting.count} ${o.waiting.count === 1 ? "customer is" : "customers are"} waiting for a person`,
      detail:
        o.waiting.longestWaitMinutes !== null
          ? `The longest has waited ${o.waiting.longestWaitMinutes} min.`
          : "",
      action: {
        label: "Reply",
        to: o.waiting.oldestId ? `/inbox/${o.waiting.oldestId}` : "/inbox",
      },
    });
  }
  // Setting up (nothing to answer from, not on a website) is shown by GettingStarted.
  if (!manager) return items;
  for (const source of o.failedSources) {
    items.push({
      tone: "red",
      title: `${source.title} could not be read`,
      detail: source.error ?? "Try uploading it again, or paste its text as an answer.",
      action: { label: "Fix", to: "/knowledge" },
    });
  }
  if (o.unanswered7d.count > 0) {
    const top = o.unanswered7d.top;
    items.push({
      tone: "amber",
      title: `${o.unanswered7d.count} ${o.unanswered7d.count === 1 ? "question" : "questions"} your bot could not answer`,
      detail: top ? `Most asked: “${top.example}” (${top.count}×)` : "",
      action: { label: "Add answers", to: "/reports" },
    });
  }
  return items;
}

/** Three steps for a new business, shown until the bot has knowledge and is on a website. */
function GettingStarted({ o }: { o: OverviewDto }) {
  const steps = [
    {
      title: "Tell your bot about your business",
      detail: "Upload your price list, menu or FAQ, or type a few questions and answers.",
      to: "/knowledge",
      action: "Add information",
      done: o.hasSources,
    },
    {
      title: "Try it out",
      detail: "Ask the questions your customers ask and check the answers.",
      to: "/test-chat",
      action: "Try your bot",
      done: false,
    },
    {
      title: "Put it on your website",
      detail: "Copy one line into your website and switch the bot on.",
      to: "/install",
      action: "Add to website",
      done: o.isLive,
    },
  ];
  return (
    <section className="rounded-xl border border-teal-200 bg-white p-5">
      <h2 className="text-base font-semibold">Getting started</h2>
      <p className="mt-0.5 text-sm text-gray-600">
        Three steps and your bot is answering customers.
      </p>
      <ol className="mt-4 space-y-3">
        {steps.map((step, i) => (
          <li key={step.title} className="flex items-start gap-3">
            <span
              className={cn(
                "grid size-7 shrink-0 place-items-center rounded-full text-sm font-semibold",
                step.done ? "bg-teal-700 text-white" : "bg-gray-100 text-gray-700",
              )}
              aria-hidden
            >
              {step.done ? <Check className="size-4" /> : i + 1}
            </span>
            <div className="min-w-0 flex-1">
              <div className={cn("text-sm font-medium", step.done && "text-gray-500 line-through")}>
                {step.title}
                {step.done && <span className="sr-only"> (done)</span>}
              </div>
              <div className="text-sm text-gray-600">{step.detail}</div>
            </div>
            {!step.done && (
              <Link
                to={step.to}
                className="shrink-0 rounded-md bg-teal-700 px-3 py-1.5 text-sm font-medium text-white hover:bg-teal-800"
              >
                {step.action}
              </Link>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}

const DOT = { amber: "bg-amber-500", red: "bg-red-600", gray: "bg-gray-400" };

export function Overview() {
  const { data: me } = useMe();
  const overview = useQuery({
    queryKey: ["overview"],
    queryFn: () => api<OverviewDto>("/overview"),
    refetchInterval: 30_000,
  });
  if (overview.isLoading) return <Spinner />;
  if (overview.error) return <ErrorText error={overview.error} />;
  const o = overview.data!;
  const manager = can(me?.role, MANAGERS);
  const attention = attentionItems(o, manager);
  const usedShare = o.today.cap ? Math.min(1, o.today.answers / o.today.cap) : 0;
  const firstName = me?.user.name.split(/\s+/)[0] ?? "";

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">
            {greeting()}
            {firstName ? `, ${firstName}` : ""}
          </h1>
          <p className="mt-1 text-sm text-gray-600">
            {o.isLive
              ? "Your bot is on your website and answering customers."
              : "Your bot is not on your website yet."}
          </p>
        </div>
        <div className="flex gap-2">
          {manager && (
            <Link
              to="/test-chat"
              className="rounded-md border border-gray-300 bg-white px-3.5 py-2 text-sm font-medium hover:bg-gray-50"
            >
              Try your bot
            </Link>
          )}
          <Link
            to="/inbox"
            className="rounded-md bg-teal-700 px-3.5 py-2 text-sm font-medium text-white hover:bg-teal-800"
          >
            Open chats
          </Link>
        </div>
      </header>

      {manager && (!o.hasSources || !o.isLive) && <GettingStarted o={o} />}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          title="Chats today"
          value={String(o.chatsToday)}
          note={`${o.assistantOnlyToday} answered by the bot alone`}
        />
        <Stat
          title="Answered by the bot"
          value={o.answeredRate7d === null ? "–" : `${Math.round(o.answeredRate7d * 100)}%`}
          note={`Last 7 days · ${o.notFound7d} not found`}
        />
        <Stat
          title="Waiting for your reply"
          value={String(o.waiting.count)}
          note={
            o.waiting.longestWaitMinutes !== null
              ? `Longest wait ${o.waiting.longestWaitMinutes} min`
              : "Nobody is waiting"
          }
        />
        <Stat
          title="New contact requests"
          value={String(o.newLeads7d)}
          note={`This week · ${o.totalLeads} in total`}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section className="rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-semibold">Needs your attention</h2>
          {attention.length === 0 ? (
            <p className="mt-3 text-sm text-gray-600">All clear. Nothing needs you right now.</p>
          ) : (
            <ul className="mt-2 divide-y divide-gray-100">
              {attention.map((item) => (
                <li key={item.title} className="flex items-start gap-3 py-3">
                  <span
                    className={cn("mt-1.5 size-2 shrink-0 rounded-full", DOT[item.tone])}
                    aria-hidden
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium">{item.title}</div>
                    {item.detail && (
                      <div className="mt-0.5 text-xs text-gray-600">{item.detail}</div>
                    )}
                  </div>
                  {item.action && (
                    <Link
                      to={item.action.to}
                      className="shrink-0 rounded-md border border-gray-300 px-2.5 py-1 text-xs font-medium hover:bg-gray-50"
                    >
                      {item.action.label}
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
          <h2 className="text-sm font-semibold">Your bot today</h2>
          <div>
            <div className="flex justify-between text-sm">
              <span>Answers used</span>
              <span className="tabular-nums">
                {o.today.answers} of {o.today.cap}
              </span>
            </div>
            <div
              className="mt-1.5 h-2 overflow-hidden rounded-full bg-gray-100"
              role="meter"
              aria-label="Answers used today"
              aria-valuemin={0}
              aria-valuemax={o.today.cap}
              aria-valuenow={o.today.answers}
            >
              <div
                className={cn(
                  "h-full rounded-full",
                  usedShare >= 0.8 ? "bg-amber-500" : "bg-teal-600",
                )}
                style={{ width: `${usedShare * 100}%` }}
              />
            </div>
          </div>
          <dl className="grid grid-cols-[1fr_auto] gap-y-1.5 text-sm">
            <dt className="text-gray-600">Typical reply time</dt>
            <dd className="tabular-nums">
              {o.today.medianFirstWordsMs === null
                ? "–"
                : `${(o.today.medianFirstWordsMs / 1000).toFixed(1)} s`}
            </dd>
            {o.today.estimatedCostUsd !== null && (
              <>
                <dt className="text-gray-600">Estimated AI cost</dt>
                <dd className="tabular-nums">${o.today.estimatedCostUsd.toFixed(2)}</dd>
              </>
            )}
            <dt className="text-gray-600">Model</dt>
            <dd className="truncate">{o.model}</dd>
          </dl>
          {o.topQuestions7d.length > 0 && (
            <div>
              <div className="text-xs font-semibold text-gray-600">Top questions this week</div>
              <ol className="mt-1 list-decimal space-y-0.5 pl-5 text-sm">
                {o.topQuestions7d.map((q) => (
                  <li key={q.example}>
                    {q.example} <span className="text-gray-500">({q.count}×)</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
