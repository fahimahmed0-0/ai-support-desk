import { describeHours, isOpenNow } from "@support-desk/shared";
import { applyChatStreamEvent } from "@support-desk/shared/stream";
import { describe, expect, it } from "vitest";
import { pino } from "pino";
import { createHashEmbedder } from "../src/ai/embeddings.ts";
import { groupQuestions } from "../src/lib/cluster.ts";
import { csvRow } from "../src/lib/csv.ts";
import { detectUploadKind } from "../src/lib/file-type.ts";
import { createBackgroundQueue, type JobHandlers } from "../src/lib/jobs.ts";
import { createMemoryRateLimiter } from "../src/lib/rate-limit.ts";
import {
  createConversationToken,
  newPublicKey,
  verifyConversationToken,
} from "../src/lib/tokens.ts";
import { asksForPerson, conversationalReply, givesContactDetails } from "../src/services/chat.ts";
import { chunkText, estimateTokens } from "../src/services/chunker.ts";
import { keywordQuery } from "../src/services/retrieval.ts";

describe("chunking", () => {
  it("keeps a short document in one chunk", () => {
    expect(chunkText("# Hours\n\nOpen at 9.")).toEqual([
      { content: "# Hours\n\nOpen at 9.", tokenCount: 5 },
    ]);
  });

  it("splits long documents into 500–800 token chunks with overlap", () => {
    const paragraph = "The quick brown fox jumps over the lazy dog near the river bank today. ";
    const text = Array.from(
      { length: 80 },
      (_, i) => `${paragraph.repeat(3)} Paragraph ${i}.`,
    ).join("\n\n");
    const chunks = chunkText(text);
    expect(chunks.length).toBeGreaterThan(3);
    for (const chunk of chunks.slice(0, -1)) {
      expect(chunk.tokenCount).toBeGreaterThanOrEqual(500);
      expect(chunk.tokenCount).toBeLessThanOrEqual(820);
    }
    // The start of each chunk repeats the end of the previous one.
    const tailOfFirst = chunks[0]!.content.slice(-100);
    expect(chunks[1]!.content.includes(tailOfFirst.slice(-60))).toBe(true);
  });

  it("starts a new chunk at a heading once the current chunk is big enough", () => {
    const body = "word ".repeat(200);
    const chunks = chunkText(`# One\n\n${body}\n\n# Two\n\n${body}`);
    expect(chunks).toHaveLength(2);
    expect(chunks[1]!.content.startsWith("# Two")).toBe(true);
  });

  it("estimates about 4 characters per token", () => {
    expect(estimateTokens("abcdefgh")).toBe(2);
  });
});

describe("opening hours", () => {
  const hours = {
    timezone: "Asia/Kolkata",
    days: { mon: { open: "09:00", close: "17:00" }, sat: { open: "22:00", close: "02:00" } },
  };

  it("uses the business's time zone", () => {
    // 2026-11-02 is a Monday. 03:30 UTC = 09:00 in Kolkata.
    expect(isOpenNow(hours, new Date("2026-11-02T03:30:00Z"))).toBe(true);
    expect(isOpenNow(hours, new Date("2026-11-02T03:29:00Z"))).toBe(false);
    expect(isOpenNow(hours, new Date("2026-11-02T11:30:00Z"))).toBe(false);
  });

  it("handles hours past midnight and closed days", () => {
    // Saturday 23:00 in Kolkata.
    expect(isOpenNow(hours, new Date("2026-11-07T17:30:00Z"))).toBe(true);
    // Tuesday: closed.
    expect(isOpenNow(hours, new Date("2026-11-03T06:00:00Z"))).toBe(false);
  });

  it("is always open with no hours set, and describes hours for prompts", () => {
    expect(isOpenNow(null)).toBe(true);
    expect(describeHours(hours)).toBe("Mon 09:00–17:00, Sat 22:00–02:00 (Asia/Kolkata)");
    const week = { open: "07:00", close: "19:00" };
    expect(
      describeHours({
        timezone: "Asia/Kolkata",
        days: {
          mon: week,
          tue: week,
          wed: week,
          thu: week,
          fri: week,
          sat: { open: "08:00", close: "16:00" },
        },
      }),
    ).toBe("Mon–Fri 07:00–19:00, Sat 08:00–16:00 (Asia/Kolkata)");
  });
});

describe("helpers", () => {
  it("signs conversation tokens per conversation", () => {
    const token = createConversationToken("s".repeat(32), "c1");
    expect(verifyConversationToken("s".repeat(32), "c1", token)).toBe(true);
    expect(verifyConversationToken("s".repeat(32), "c2", token)).toBe(false);
    expect(verifyConversationToken("x".repeat(32), "c1", token)).toBe(false);
    expect(verifyConversationToken("s".repeat(32), "c1", undefined)).toBe(false);
    expect(newPublicKey()).toMatch(/^pk_[A-Za-z0-9]{24}$/);
  });

  it("limits per key per window", () => {
    let now = 0;
    const limiter = createMemoryRateLimiter(() => now);
    expect([1, 2, 3].map(() => limiter.hit("k", 2, 1000))).toEqual([true, true, false]);
    now = 1001;
    expect(limiter.hit("k", 2, 1000)).toBe(true);
  });

  it("detects file types from content, not names", () => {
    expect(detectUploadKind(Buffer.from("%PDF-1.7 ..."), "menu.pdf")).toBe("pdf");
    expect(detectUploadKind(Buffer.from("%PDF-1.7 ..."), "menu.txt")).toBeNull();
    expect(detectUploadKind(Buffer.from("MZ\x90"), "virus.pdf")).toBeNull();
    expect(detectUploadKind(Buffer.from("PK\x03\x04....word/document.xml"), "a.docx")).toBe("docx");
    expect(detectUploadKind(Buffer.from("PK\x03\x04....xl/workbook.xml"), "a.docx")).toBeNull();
    expect(detectUploadKind(Buffer.from("# Hello"), "notes.md")).toBe("md");
    expect(detectUploadKind(Buffer.from([0x00, 0x01]), "notes.txt")).toBeNull();
  });

  it("writes safe CSV cells", () => {
    expect(csvRow(["a", 'say "hi"', "x,y", null, "=cmd()"])).toBe('a,"say ""hi""","x,y",,\'=cmd()');
  });

  it("builds keyword queries from meaningful words", () => {
    expect(keywordQuery("What time do you open on Sunday?")).toBe("time | open | sunday");
    expect(keywordQuery("a to be")).toBe("");
  });

  it("groups similar questions", async () => {
    const embedder = createHashEmbedder();
    const texts = ["do you deliver", "do you deliver on sunday", "how much is a cake"];
    const vectors = await embedder.embedPassages(texts);
    const groups = groupQuestions(
      texts.map((text, i) => ({ text, embedding: vectors[i]! })),
      0.6,
    );
    expect(groups[0]).toMatchObject({ count: 2, example: "do you deliver" });
  });

  it("spots plain requests for a person", () => {
    expect(asksForPerson("Can I talk to a human?")).toBe(true);
    expect(asksForPerson("I want to speak with someone from the team")).toBe(true);
    expect(asksForPerson("Is there a real person here")).toBe(true);
    expect(asksForPerson("How many people can the cake serve?")).toBe(false);
  });

  it("answers pure greetings and pleasantries without matching real questions", () => {
    const welcome = "Welcome to Sunrise Bakery!";
    expect(conversationalReply("Hi", welcome)).toBe(welcome);
    expect(conversationalReply("Hello there!", welcome)).toBe(welcome);
    expect(conversationalReply("Good morning", welcome)).toBe(welcome);
    expect(conversationalReply("Thanks!", welcome)).toContain("You're welcome");
    expect(conversationalReply("Got it", welcome)).toContain("Sounds good");
    expect(conversationalReply("Bye!", welcome)).toContain("Goodbye");
    expect(conversationalReply("Hi, where are you located?", welcome)).toBeNull();
    expect(conversationalReply("Hello! Can I talk to a person?", welcome)).toBeNull();
  });

  it("knows when a visitor gives details to be contacted (the lead tool is then required)", () => {
    expect(
      givesContactDetails(
        "Please call me back about a birthday cake. My name is Asha Rao, phone 98765 43210",
      ),
    ).toBe(true);
    expect(givesContactDetails("my email is sam@example.com")).toBe(true);
    expect(givesContactDetails("Can you contact me at +44 7700 900123?")).toBe(true);
    // Details without asking to be contacted, or asking without details: the AI decides.
    expect(givesContactDetails("Where is order 12345678?")).toBe(false);
    expect(givesContactDetails("Please call me back")).toBe(false);
  });

  it("runs background jobs sequentially with retries and graceful stop", async () => {
    let attempts = 0;
    let active = 0;
    let maxActive = 0;
    const handlers: JobHandlers = {
      "ingest-source": async (_data, meta) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        try {
          attempts += 1;
          if (!meta?.finalAttempt && attempts < 2) throw new Error("transient");
        } finally {
          active -= 1;
        }
      },
      "retention-cleanup": async () => {},
      "demo-reset": async () => {},
    };
    const bg = createBackgroundQueue(() => handlers, pino({ level: "silent" }));
    await bg.queue.send("ingest-source", { orgId: "o1", sourceId: "s1" });
    await bg.queue.send("ingest-source", { orgId: "o1", sourceId: "s2" });
    await bg.stop();
    expect(attempts).toBe(3);
    expect(maxActive).toBe(1);
  });

  it("applies streamed chat events and removes empty pending bubbles on error", () => {
    const visitor = {
      id: "m1",
      role: "visitor" as const,
      content: "hi",
      citations: [],
      answerStatus: null,
      incomplete: false,
      rating: null,
      createdAt: "2026-01-01T00:00:00Z",
    };
    let list = applyChatStreamEvent([], { type: "visitor_message", message: visitor }, "p1");
    expect(list).toHaveLength(2);
    list = applyChatStreamEvent(list, { type: "error", code: "err", message: "boom" }, "p1");
    expect(list).toEqual([visitor]);
  });
});
