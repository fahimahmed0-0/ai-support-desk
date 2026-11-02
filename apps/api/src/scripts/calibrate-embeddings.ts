// pnpm --filter @support-desk/api exec tsx src/scripts/calibrate-embeddings.ts [model]
//
// Sets the minimum similarity for an embedding model from the demo data: for each eval
// question, the best similarity among the chunks of the source it should cite (answerable)
// or among all chunks (unanswerable). A good threshold sits between the two groups.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { EmbeddingModel } from "@support-desk/shared";
import { createEmbedder, SIMILARITY, similarity } from "../ai/embeddings.ts";
import { chunkText } from "../services/chunker.ts";
import { loadDemoBusinesses, loadDemoDocuments } from "../services/demo.ts";

const model = (process.argv[2] ?? "Xenova/bge-small-en-v1.5") as EmbeddingModel;
const embedder = createEmbedder(model);
const evalsDir = fileURLToPath(new URL("../../../../evals/", import.meta.url));

const answerable: number[] = [];
const unanswerable: number[] = [];

for (const business of await loadDemoBusinesses()) {
  const chunks: Array<{ title: string; vector: number[] }> = [];
  for (const doc of await loadDemoDocuments(business.slug)) {
    const pieces = chunkText(doc.content);
    const vectors = await embedder.embedPassages(pieces.map((p) => `${doc.title}\n${p.content}`));
    vectors.forEach((vector) => chunks.push({ title: doc.title, vector }));
  }
  const files = (await readdir(evalsDir)).filter((f) => f === `${business.slug}.json`);
  for (const file of files) {
    const suite = JSON.parse(await readFile(path.join(evalsDir, file), "utf8")) as {
      questions: Array<{ question: string; answerable: boolean; source?: string }>;
    };
    for (const q of suite.questions) {
      const v = await embedder.embedQuery(q.question);
      if (q.answerable) {
        const wanted = (q.source ?? "").split("|");
        const best = Math.max(
          ...chunks.filter((c) => wanted.includes(c.title)).map((c) => similarity(v, c.vector)),
        );
        answerable.push(best);
      } else {
        unanswerable.push(Math.max(...chunks.map((c) => similarity(v, c.vector))));
      }
    }
  }
}

const sorted = (xs: number[]) => [...xs].sort((a, b) => a - b);
const pct = (xs: number[], p: number) => sorted(xs)[Math.floor((xs.length - 1) * p)]!;
console.log(`Model: ${model} (current minimum: ${SIMILARITY[model].minSimilarity})`);
console.log(
  `Answerable, best chunk of the right source: min ${pct(answerable, 0).toFixed(3)}, 10th pct ${pct(answerable, 0.1).toFixed(3)}, median ${pct(answerable, 0.5).toFixed(3)}`,
);
console.log(
  `Unanswerable, best chunk anywhere:        median ${pct(unanswerable, 0.5).toFixed(3)}, max ${pct(unanswerable, 1).toFixed(3)}`,
);
for (const t of [0.4, 0.45, 0.5, 0.55, 0.6, 0.75, 0.8, 0.85]) {
  const kept = answerable.filter((s) => s >= t).length;
  const blocked = unanswerable.filter((s) => s < t).length;
  console.log(
    `  threshold ${t.toFixed(2)}: keeps ${kept}/${answerable.length} answerable, stops ${blocked}/${unanswerable.length} unanswerable before the AI`,
  );
}
