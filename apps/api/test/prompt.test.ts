import { describe, expect, it } from "vitest";
import {
  buildSystemPrompt,
  formatNumberedSources,
  parseNumberedCitations,
  trimLeadingNonVisitorTurns,
} from "../src/ai/prompt.ts";
import { captureLeadInput } from "../src/ai/tools.ts";
import { CHUNKS } from "./helpers.ts";

describe("numbered citations", () => {
  it("numbers sources from 1", () => {
    expect(formatNumberedSources(CHUNKS)).toBe(
      "[1] Opening hours\nOpen Saturday 8am to 4pm.\n\n[2] Delivery\nDelivery costs $5.",
    );
  });

  it("maps [n], [n][m] and [n, m] back to chunks, once each, ignoring unknown numbers", () => {
    const citations = parseNumberedCitations(
      "Open at 8am [1]. Delivery is $5 [2][1]. See [1, 2] and [7].",
      CHUNKS,
    );
    expect(citations.map((c) => [c.index, c.chunkId])).toEqual([
      [1, "c1"],
      [2, "c2"],
    ]);
  });

  it("finds no citations in an answer without markers", () => {
    expect(parseNumberedCitations("I'm not sure.", CHUNKS)).toEqual([]);
  });
});

describe("history", () => {
  it("drops the bot's welcome message so the first turn is the visitor's", () => {
    const trimmed = trimLeadingNonVisitorTurns([
      { role: "bot", content: "Hi! How can I help?" },
      { role: "visitor", content: "Do you deliver?" },
      { role: "bot", content: "Yes [1]" },
    ]);
    expect(trimmed.map((t) => t.role)).toEqual(["visitor", "bot"]);
  });
});

describe("system prompt", () => {
  it("adds the business settings after the platform rules", () => {
    const prompt = buildSystemPrompt({
      businessName: "Sunrise Bakery",
      tone: "warm",
      language: "en",
    });
    expect(prompt).toContain("Answer only from the sources");
    expect(prompt).toContain("- Name: Sunrise Bakery");
    expect(prompt).not.toContain("Opening hours:");
  });
});

describe("capture_lead input", () => {
  it("treats empty or null fields from the model as not given", () => {
    const parsed = captureLeadInput.safeParse({
      name: "Asha Rao",
      phone: "98765 43210",
      email: "",
      preferred_time: "evenings",
      note: null,
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).toMatchObject({ name: "Asha Rao", phone: "98765 43210", email: undefined });
    expect(captureLeadInput.safeParse({ name: "Asha", phone: "", email: "" }).success).toBe(false);
  });

  it("needs a phone number or an email", () => {
    expect(captureLeadInput.safeParse({ name: "Ana" }).success).toBe(false);
    expect(captureLeadInput.safeParse({ name: "Ana", email: "ana@example.com" }).success).toBe(
      true,
    );
  });
});
