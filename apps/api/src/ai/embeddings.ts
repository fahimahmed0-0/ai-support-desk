// Free local embeddings: a small open model runs inside this process on the CPU, so
// client documents never leave our server. The model (~35 MB) downloads on first use.
import { type FeatureExtractionPipeline, pipeline } from "@huggingface/transformers";
import { EMBEDDING_DIMENSIONS, type EmbeddingModel } from "@support-desk/shared";

// Each model was trained with its own prefixes; leaving them out lowers search quality.
const PREFIXES: Record<Exclude<EmbeddingModel, "hash">, { query: string; passage: string }> = {
  "Xenova/bge-small-en-v1.5": {
    query: "Represent this sentence for searching relevant passages: ",
    passage: "",
  },
  "Xenova/multilingual-e5-small": { query: "query: ", passage: "passage: " },
};

/**
 * Below `minSimilarity` a chunk is not used to answer; at or above `groupSimilarity` two
 * questions count as the same question in the reports. Models score on different scales
 * (e5 rates almost everything above 0.7), so each has its own.
 *
 * bge-small, measured on the demo data with scripts/calibrate-embeddings.ts (2026-10-30):
 * the right source's best chunk scored 0.36–0.80 (median 0.61) for the 60 answerable eval
 * questions, and unanswerable questions still found chunks at 0.36–0.73 (median 0.54).
 * The ranges overlap, so this is only a first filter: 0.35 keeps every answerable
 * question, and the platform rules make the model decline the rest. multilingual-e5 is
 * not calibrated yet; run the script before using it.
 */
export const SIMILARITY: Record<
  EmbeddingModel,
  { minSimilarity: number; groupSimilarity: number }
> = {
  "Xenova/bge-small-en-v1.5": { minSimilarity: 0.35, groupSimilarity: 0.8 },
  "Xenova/multilingual-e5-small": { minSimilarity: 0.8, groupSimilarity: 0.9 },
  hash: { minSimilarity: 0.15, groupSimilarity: 0.6 },
};

const BATCH_SIZE = 32;

export interface Embedder {
  readonly model: EmbeddingModel;
  embedPassages(texts: string[]): Promise<number[][]>;
  embedQuery(text: string): Promise<number[]>;
}

export function createLocalEmbedder(model: Exclude<EmbeddingModel, "hash">): Embedder {
  let extractor: Promise<FeatureExtractionPipeline> | undefined;
  // Loaded once per process, on first use; the worker keeps it in memory.
  const load = () => (extractor ??= pipeline("feature-extraction", model, { dtype: "q8" }));

  async function embed(texts: string[]): Promise<number[][]> {
    const run = await load();
    const vectors: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH_SIZE) {
      const output = await run(texts.slice(i, i + BATCH_SIZE), {
        pooling: "mean",
        normalize: true,
      });
      vectors.push(...(output.tolist() as number[][]));
    }
    return vectors;
  }

  return {
    model,
    embedPassages: (texts) => embed(texts.map((text) => PREFIXES[model].passage + text)),
    async embedQuery(text) {
      const [vector] = await embed([PREFIXES[model].query + text]);
      return vector!;
    },
  };
}

function fnv1a(word: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < word.length; i++) {
    hash ^= word.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

/**
 * Bag-of-words vectors from hashed words: similar wording gives similar vectors. Instant
 * and offline, for tests and end-to-end runs; it does not understand meaning.
 */
export function createHashEmbedder(): Embedder {
  const embed = (text: string) => {
    const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
    for (const word of text.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? []) {
      const h = fnv1a(word);
      vector[h % EMBEDDING_DIMENSIONS]! += h & 0x80000000 ? -1 : 1;
    }
    const norm = Math.hypot(...vector) || 1;
    return vector.map((v) => v / norm);
  };
  return {
    model: "hash",
    embedPassages: async (texts) => texts.map(embed),
    embedQuery: async (text) => embed(text),
  };
}

export function createEmbedder(model: EmbeddingModel): Embedder {
  return model === "hash" ? createHashEmbedder() : createLocalEmbedder(model);
}

/** Cosine similarity of two normalized vectors (their dot product). */
export function similarity(a: number[], b: number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i]! * b[i]!;
  return sum;
}
