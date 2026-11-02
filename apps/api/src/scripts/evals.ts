// pnpm evals [--model=claude-haiku-5-5] [--business=sunrise-bakery] [--delay-ms=4000] [--seed]
//
// The accuracy test. Runs every question in evals/*.json through the real chat pipeline
// (retrieval + the AI model) on the demo businesses, then checks each answer for the
// required facts, the right source, and "not sure" on the questions the documents do not
// answer. Each run costs money on a paid model, so it is run by hand, not on every push.
// --model compares models on the same questions; nothing else changes between runs.
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { schema } from "@support-desk/db";
import { DEFAULT_MODELS, estimateCostUsd, type MessageDto } from "@support-desk/shared";
import { eq } from "drizzle-orm";
import { bootstrap } from "../bootstrap.ts";
import { getBot } from "../services/bots.ts";
import { handleMessage } from "../services/chat.ts";
import { startConversation } from "../services/conversations.ts";
import { resetDemo } from "../services/demo.ts";

const EVALS_DIR = fileURLToPath(new URL("../../../../evals/", import.meta.url));

interface EvalQuestion {
  id: string;
  question: string;
  answerable: boolean;
  /** Every item must appear in the answer; "a|b" means either. */
  mustInclude?: string[];
  /** The source the answer must cite; "a|b" means either. */
  source?: string;
}

interface EvalFile {
  business: string;
  questions: EvalQuestion[];
}

const NOT_SURE =
  /not sure|don't know|do not know|no information|couldn't find|can't find|cannot find|not able to (find|help)|connect you with a person|talk to a person/i;

/** Lowercase, and "1,200" / "₹1200" / "1 200" all become "1200". */
function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/₹|rs\.?\s?/g, "")
    .replace(/(\d)[,\s](?=\d{3}\b)/g, "$1");
}

function grade(q: EvalQuestion, message: MessageDto | null): { pass: boolean; reason: string } {
  if (!message) return { pass: false, reason: "no answer" };
  const text = normalize(message.content);
  if (!q.answerable) {
    const declined = message.answerStatus !== "answered" || NOT_SURE.test(message.content);
    return declined
      ? { pass: true, reason: "said not sure" }
      : { pass: false, reason: "INVENTED an answer" };
  }
  const missing = (q.mustInclude ?? []).filter(
    (item) => !item.split("|").some((alt) => text.includes(normalize(alt))),
  );
  if (missing.length) return { pass: false, reason: `missing: ${missing.join(", ")}` };
  const wanted = (q.source ?? "").split("|").filter(Boolean);
  if (wanted.length && !message.citations.some((c) => wanted.includes(c.title))) {
    return {
      pass: false,
      reason: `wrong source: ${message.citations.map((c) => c.title).join(", ") || "none"}`,
    };
  }
  return { pass: true, reason: "ok" };
}

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=");
    return [k, v ?? "true"];
  }),
);
const delayMs = Number(args["delay-ms"] ?? 0);

const { ctx, close } = await bootstrap(process.env, { inlineJobs: true });
try {
  const demoCount = (await ctx.db.select().from(schema.organization)).filter((o) =>
    (o.metadata ?? "").includes('"demo":true'),
  ).length;
  if (args.seed || demoCount < 3) {
    console.log("Seeding the demo businesses…");
    await resetDemo(ctx);
  }

  const files = (await readdir(EVALS_DIR)).filter((f) => f.endsWith(".json"));
  const suites: EvalFile[] = [];
  for (const file of files) {
    const suite = JSON.parse(await readFile(path.join(EVALS_DIR, file), "utf8")) as EvalFile;
    if (!args.business || args.business === suite.business) suites.push(suite);
  }

  const results = [];
  for (const suite of suites) {
    const [org] = await ctx.db
      .select()
      .from(schema.organization)
      .where(eq(schema.organization.slug, suite.business));
    if (!org) throw new Error(`Demo business ${suite.business} not found`);
    const original = await getBot(ctx.db, org.id);
    // The run must not stop at the demo's daily cap, and may try another model.
    await ctx.db
      .update(schema.bot)
      .set({ dailyMessageCap: 100_000, model: args.model ?? original.model })
      .where(eq(schema.bot.id, original.id));
    const bot = await getBot(ctx.db, org.id);
    try {
      for (const q of suite.questions) {
        const conversation = await startConversation(ctx, {
          orgId: org.id,
          botId: bot.id,
          visitorId: `eval:${q.id}`,
          isTest: true,
        });
        let message: MessageDto | null = null;
        for await (const event of handleMessage(ctx, {
          bot,
          conversation,
          text: q.question,
          channel: "test",
        })) {
          if (event.type === "done") message = event.message;
        }
        const [row] = message
          ? await ctx.db.select().from(schema.message).where(eq(schema.message.id, message.id))
          : [];
        const usage = {
          inputTokens: row?.inputTokens ?? 0,
          outputTokens: row?.outputTokens ?? 0,
          cacheReadTokens: row?.cacheReadTokens ?? 0,
        };
        const verdict = grade(q, message);
        results.push({
          business: suite.business,
          id: q.id,
          answerable: q.answerable,
          question: q.question,
          ...verdict,
          answer: message?.content ?? null,
          citations: message?.citations.map((c) => c.title) ?? [],
          model: row?.model ?? null,
          firstWordsMs: row?.latencyMs ?? null,
          costUsd: row?.model ? (estimateCostUsd(row.model, usage) ?? 0) : 0,
        });
        console.log(
          `${verdict.pass ? "PASS" : "FAIL"}  ${q.id}  ${q.question}  (${verdict.reason})`,
        );
        if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
      }
    } finally {
      await ctx.db
        .update(schema.bot)
        .set({ dailyMessageCap: original.dailyMessageCap, model: original.model })
        .where(eq(schema.bot.id, original.id));
    }
  }

  const passed = results.filter((r) => r.pass).length;
  const invented = results.filter((r) => !r.answerable && !r.pass).length;
  const latencies = results
    .flatMap((r) => (r.firstWordsMs === null ? [] : [r.firstWordsMs]))
    .sort((a, b) => a - b);
  const model = args.model ?? ctx.env.AI_MODEL ?? DEFAULT_MODELS[ctx.env.AI_PROVIDER];
  const summary = {
    ranAt: new Date().toISOString(),
    model,
    provider: ctx.env.AI_PROVIDER,
    embeddingModel: ctx.env.EMBEDDING_MODEL,
    questions: results.length,
    passed,
    score: results.length ? Math.round((passed / results.length) * 1000) / 10 : 0,
    invented,
    medianFirstWordsMs: latencies.length ? latencies[Math.floor(latencies.length / 2)] : null,
    totalCostUsd: Math.round(results.reduce((t, r) => t + r.costUsd, 0) * 1e6) / 1e6,
  };
  await mkdir(path.join(EVALS_DIR, "results"), { recursive: true });
  const file = path.join(
    EVALS_DIR,
    "results",
    `${summary.ranAt.slice(0, 10)}-${model.replace(/[^a-z0-9.-]/gi, "_")}.json`,
  );
  await writeFile(file, JSON.stringify({ summary, results }, null, 2));

  console.log("\n", summary);
  console.log(
    `\nREADME line: | ${summary.ranAt.slice(0, 10)} | ${model} | ${summary.score}% (${passed}/${results.length}) | ${invented} | ${summary.medianFirstWordsMs ?? "n/a"} ms | $${summary.totalCostUsd} |`,
  );
  console.log(`Saved ${file}`);
} finally {
  await close();
}
