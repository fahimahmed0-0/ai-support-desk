import type { MessageDto } from "@support-desk/shared";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "../lib/utils.ts";
import { Badge } from "./ui.tsx";

const WHO = { visitor: "Customer", bot: "Bot", agent: "Team" } as const;

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });

/** One chat message as plain text (never HTML), with its sources under it. */
export function ChatMessage({ message, streaming }: { message: MessageDto; streaming?: boolean }) {
  const mine = message.role !== "visitor";
  const sources = [...new Set(message.citations.map((c) => c.title))];
  return (
    <div className={cn("flex flex-col", mine ? "items-start" : "items-end")}>
      <div className="mb-1 flex flex-wrap items-center gap-1.5 text-xs text-gray-600">
        {message.role === "bot" && (
          <span className="rounded bg-teal-50 px-1 text-[10px] font-semibold text-teal-800">
            AI
          </span>
        )}
        {WHO[message.role]}
        {!streaming && <span className="text-gray-500">· {time(message.createdAt)}</span>}
        {message.answerStatus === "not_found" && <Badge color="yellow">not found</Badge>}
        {message.incomplete && <Badge color="red">cut off</Badge>}
      </div>
      <div
        className={cn(
          "max-w-[80%] rounded-xl px-3 py-2 text-sm whitespace-pre-wrap",
          message.role === "visitor" && "rounded-br-sm bg-gray-900 text-white",
          message.role === "bot" && "rounded-bl-sm bg-gray-100",
          message.role === "agent" && "rounded-bl-sm border border-teal-200 bg-teal-50",
        )}
      >
        {/* [n] source markers are left out; the sources are named under the message. */}
        {message.content.replace(/\s*\[\d+\]/g, "") || (streaming ? "…" : "")}
      </div>
      {(sources.length > 0 || message.rating) && (
        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-gray-600">
          {sources.map((title) => (
            <span key={title} className="rounded-full border border-gray-300 px-2 py-0.5">
              {title}
            </span>
          ))}
          {message.rating === 1 && (
            <span className="inline-flex items-center gap-1 text-green-800">
              <ThumbsUp className="size-3.5" aria-hidden /> Visitor found this helpful
            </span>
          )}
          {message.rating === -1 && (
            <span className="inline-flex items-center gap-1 text-red-800">
              <ThumbsDown className="size-3.5" aria-hidden /> Visitor found this unhelpful
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** A thin line in the chat for something that happened, such as a lead or a handoff. */
export function ChatEvent({ children }: { children: ReactNode }) {
  return (
    <div className="flex justify-center">
      <span className="rounded-full border border-gray-200 bg-white px-3 py-1 text-xs text-gray-600">
        {children}
      </span>
    </div>
  );
}
