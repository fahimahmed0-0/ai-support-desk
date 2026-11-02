// "fake" and "hash" are offline stand-ins for tests, end-to-end runs and working without keys.
// The environment schema refuses them in production.
export const AI_PROVIDERS = ["gemini", "anthropic", "cloudflare", "fake"] as const;
export type AiProviderName = (typeof AI_PROVIDERS)[number];

export const DEFAULT_MODELS: Record<AiProviderName, string> = {
  gemini: "gemini-3.8-flash",
  anthropic: "claude-haiku-5-5",
  cloudflare: "@cf/qwen/qwen3-30b-a3b-fp8",
  fake: "fake-echo",
};

export const EMBEDDING_MODELS = [
  "Xenova/bge-small-en-v1.5",
  "Xenova/multilingual-e5-small",
  "hash",
] as const;
export type EmbeddingModel = (typeof EMBEDDING_MODELS)[number];

// Paid-tier prices in USD per million tokens, checked 2026-10-29 against
// platform.claude.com/docs/en/about-claude/pricing, ai.google.dev/gemini-api/docs/pricing
// and developers.cloudflare.com/workers-ai/platform/pricing. Free-tier use costs $0, but
// usage_daily records the paid price so the owner sees what production would cost.
interface ModelPrice {
  input: number;
  output: number;
  cacheRead: number;
}

const MODEL_PRICES: Record<string, ModelPrice> = {
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheRead: 0.01 },
  "claude-sonnet-5-5": { input: 2, output: 10, cacheRead: 0.1 },
  // Gemini 3.8 Flash doubles to $1.50 / $7.50 on 2027-01-01.
  "gemini-3.8-flash": { input: 0.75, output: 3.75, cacheRead: 0.75 },
  "gemini-3.5-flash-lite": { input: 0.3, output: 2.5, cacheRead: 0.3 },
  "gemini-3.1-flash-lite": { input: 0.25, output: 1.5, cacheRead: 0.25 },
  "@cf/qwen/qwen3-30b-a3b-fp8": { input: 0.051, output: 0.335, cacheRead: 0.051 },
  "fake-echo": { input: 0, output: 0, cacheRead: 0 },
};

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
}

/** Estimated cost in USD, or null when the model has no known price. */
export function estimateCostUsd(model: string, usage: TokenUsage): number | null {
  const price = MODEL_PRICES[model];
  if (!price) return null;
  return (
    (usage.inputTokens * price.input +
      usage.outputTokens * price.output +
      usage.cacheReadTokens * price.cacheRead) /
    1_000_000
  );
}

/** Which provider serves a model ID, so a bot's own `model` setting picks the right adapter. */
export function providerForModel(model: string): AiProviderName {
  if (model.startsWith("claude-")) return "anthropic";
  if (model.startsWith("gemini-")) return "gemini";
  if (model.startsWith("@cf/")) return "cloudflare";
  if (model.startsWith("fake-")) return "fake";
  throw new Error(`Unknown model "${model}": expected a claude-, gemini- or @cf/ model ID`);
}
