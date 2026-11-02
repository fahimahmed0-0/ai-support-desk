// pnpm ai:smoke ["your question"] [--skip-embeddings]
//
// Runs the whole free answer path once: embeds a demo FAQ with the local model, picks the
// best chunks for the question, and streams an answer from AI_PROVIDER. Uses DEMO DATA
// ONLY, so it is safe on free-tier keys.
import {
  aiEnvSchema,
  estimateCostUsd,
  MAX_CHUNKS_PER_ANSWER,
  parseEnv,
} from "@support-desk/shared";
import { createEmbedder, similarity } from "../ai/embeddings.ts";
import { buildSystemPrompt, createChatProvider, SUPPORT_TOOLS } from "../ai/index.ts";
import type { KnowledgeChunk } from "../ai/provider.ts";

const DEMO_CHUNKS: KnowledgeChunk[] = [
  {
    id: "demo-1",
    sourceId: "demo-faq",
    title: "Opening hours",
    content:
      "Sunrise Bakery is open Monday to Friday 7am to 6pm, Saturday 8am to 4pm, and closed on Sunday.",
  },
  {
    id: "demo-2",
    sourceId: "demo-faq",
    title: "Custom cakes",
    content:
      "Custom birthday and wedding cakes need 5 days' notice. Prices start at $45 for a 6-inch cake.",
  },
  {
    id: "demo-3",
    sourceId: "demo-faq",
    title: "Allergies",
    content:
      "All bread is baked in a kitchen that handles nuts, wheat and dairy. Gluten-free loaves are available on Thursdays.",
  },
  {
    id: "demo-4",
    sourceId: "demo-faq",
    title: "Delivery",
    content: "We deliver within 10 km for orders over $30. Delivery costs $5.",
  },
];

const args = process.argv.slice(2);
const skipEmbeddings = args.includes("--skip-embeddings");
const question = args.find((arg) => !arg.startsWith("--")) ?? "What time do you open on Saturday?";

const env = parseEnv(aiEnvSchema, process.env);

let chunks = DEMO_CHUNKS;
if (!skipEmbeddings) {
  const embedder = createEmbedder(env.EMBEDDING_MODEL);
  console.log(`Embedding ${DEMO_CHUNKS.length} demo chunks with ${embedder.model} (local, free)…`);
  const started = performance.now();
  const passageVectors = await embedder.embedPassages(DEMO_CHUNKS.map((c) => c.content));
  const queryVector = await embedder.embedQuery(question);
  const ranked = DEMO_CHUNKS.map((chunk, i) => ({
    chunk,
    score: similarity(queryVector, passageVectors[i]!),
  }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.min(3, MAX_CHUNKS_PER_ANSWER));
  console.log(`Embedded in ${Math.round(performance.now() - started)} ms. Best matches:`);
  for (const { chunk, score } of ranked) console.log(`  ${score.toFixed(3)}  ${chunk.title}`);
  chunks = ranked.map((r) => r.chunk);
}

const provider = createChatProvider(env);
console.log(`\nAsking ${provider.name} (${provider.model}): ${question}\n`);

const started = performance.now();
let firstWordMs: number | undefined;
for await (const event of provider.streamAnswer({
  system: buildSystemPrompt({ businessName: "Sunrise Bakery", tone: "friendly", language: "en" }),
  history: [],
  question,
  chunks,
  tools: SUPPORT_TOOLS,
})) {
  if (event.type === "text") {
    firstWordMs ??= performance.now() - started;
    process.stdout.write(event.text);
    continue;
  }
  const { result } = event;
  const cost = estimateCostUsd(result.model, result.usage);
  console.log("\n");
  console.log(`Served by:    ${result.provider} (${result.model})`);
  console.log(`Stop reason:  ${result.stopReason}`);
  console.log(
    `Citations:    ${result.citations.map((c) => `[${c.index}] ${c.title}`).join(", ") || "none"}`,
  );
  if (result.toolCalls.length) console.log(`Tool calls:   ${JSON.stringify(result.toolCalls)}`);
  console.log(
    `Tokens:       ${result.usage.inputTokens} in, ${result.usage.outputTokens} out, ${result.usage.cacheReadTokens} cached`,
  );
  console.log(
    `First words:  ${firstWordMs === undefined ? "n/a" : `${Math.round(firstWordMs)} ms`}`,
  );
  console.log(
    `Paid-tier cost of this answer: ${cost === null ? "unknown model price" : `$${cost.toFixed(6)}`} (free tier: $0)`,
  );
}
