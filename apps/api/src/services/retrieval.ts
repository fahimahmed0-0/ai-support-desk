// Hybrid search: 20 chunks by meaning (pgvector) + 20 by keywords (full-text), merged with
// reciprocal rank fusion. Chunks below the model's minimum similarity are dropped.
import { toVector } from "@support-desk/db";
import { MAX_CHUNKS_PER_ANSWER, type SearchHitDto } from "@support-desk/shared";
import { sql } from "drizzle-orm";
import { SIMILARITY } from "../ai/embeddings.ts";
import type { ChatTurn } from "../ai/provider.ts";
import type { AppContext } from "../context.ts";

const CANDIDATES = 20;
// The usual reciprocal-rank-fusion constant: rank r adds 1 / (60 + r).
const RRF_K = 60;

const STOPWORDS = new Set(
  "the and for are but not you your yours with what when where which who whom why how can could would should will does did have has had this that these those from into about there their them they our ours was were been being any all also just than then very too some more most other such only own same off over under again once here out its it's i'm i've do is am an a of to in on at by or if be me my we us so no".split(
    " ",
  ),
);

/** An OR full-text query of the question's meaningful words: "hours | sunday | open". */
export function keywordQuery(text: string): string {
  const words = (text.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []).filter(
    (w) => !STOPWORDS.has(w),
  );
  return [...new Set(words)].slice(0, 12).join(" | ");
}

interface Row {
  chunk_id: string;
  source_id: string;
  title: string;
  content: string;
  similarity: number;
  score: number;
}

export async function searchChunks(
  ctx: Pick<AppContext, "db">,
  args: { orgId: string; botId: string; embedding: number[]; keywords: string },
): Promise<SearchHitDto[]> {
  const vector = toVector(args.embedding);
  const keywordCte = args.keywords
    ? sql`select c.id, row_number() over (order by ts_rank(c.tsv, q.query) desc) as rnk
          from chunk c, to_tsquery('simple', ${args.keywords}) as q(query)
          where c.org_id = ${args.orgId} and c.bot_id = ${args.botId} and c.tsv @@ q.query
          order by ts_rank(c.tsv, q.query) desc limit ${CANDIDATES}`
    : sql`select null::uuid as id, null::bigint as rnk where false`;

  const result = (await ctx.db.execute(sql`
    with by_meaning as (
      select c.id, row_number() over (order by c.embedding <=> ${vector}::vector) as rnk
      from chunk c
      where c.org_id = ${args.orgId} and c.bot_id = ${args.botId} and c.embedding is not null
      order by c.embedding <=> ${vector}::vector
      limit ${CANDIDATES}
    ),
    by_keyword as (${keywordCte})
    select c.id as chunk_id, c.source_id, s.title, c.content,
      (1 - (c.embedding <=> ${vector}::vector))::float8 as similarity,
      (coalesce(1.0 / (${RRF_K} + m.rnk), 0) + coalesce(1.0 / (${RRF_K} + k.rnk), 0))::float8 as score
    from chunk c
    join source s on s.id = c.source_id
    left join by_meaning m on m.id = c.id
    left join by_keyword k on k.id = c.id
    where c.org_id = ${args.orgId} and (m.id is not null or k.id is not null) and c.embedding is not null
    order by score desc
    limit ${CANDIDATES}
  `)) as unknown as { rows: Row[] };

  return result.rows.map((r) => ({
    chunkId: r.chunk_id,
    sourceId: r.source_id,
    title: r.title,
    content: r.content,
    similarity: Number(r.similarity),
    score: Number(r.score),
  }));
}

export interface RetrievalResult {
  hits: SearchHitDto[];
  /** The question's own embedding, saved on the visitor message for the reports. */
  questionEmbedding: number[];
}

/**
 * Finds the best chunks for a question. Recent visitor turns are added to the search text,
 * so a follow-up like "and on Sunday?" still finds the opening-hours chunk.
 */
export async function retrieve(
  ctx: Pick<AppContext, "db" | "embedder">,
  args: { orgId: string; botId: string; question: string; history: ChatTurn[] },
): Promise<RetrievalResult> {
  const recent = args.history
    .filter((t) => t.role === "visitor")
    .slice(-2)
    .map((t) => t.content);
  const searchText = [...recent, args.question].join("\n");
  const questionEmbedding = await ctx.embedder.embedQuery(args.question);
  const searchEmbedding = recent.length
    ? await ctx.embedder.embedQuery(searchText)
    : questionEmbedding;

  const hits = await searchChunks(ctx, {
    orgId: args.orgId,
    botId: args.botId,
    embedding: searchEmbedding,
    keywords: keywordQuery(args.question),
  });
  const { minSimilarity } = SIMILARITY[ctx.embedder.model];
  return {
    hits: hits.filter((h) => h.similarity >= minSimilarity).slice(0, MAX_CHUNKS_PER_ANSWER),
    questionEmbedding,
  };
}
