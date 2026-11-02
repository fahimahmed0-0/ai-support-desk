// The ingest-source job: file → text → chunks → embeddings → saved, searchable chunks.
import { schema } from "@support-desk/db";
import { and, eq } from "drizzle-orm";
import type { AppContext } from "../context.ts";
import { MIME_TYPES, type UploadKind } from "../lib/file-type.ts";
import { chunkText, cleanText } from "./chunker.ts";
import { extractText, PermanentIngestError } from "./extract.ts";

const KIND_BY_MIME = Object.fromEntries(
  Object.entries(MIME_TYPES).map(([kind, mime]) => [mime, kind]),
) as Record<string, UploadKind>;

const GENERIC_FAILURE =
  "We couldn't process this file. Please try again, or contact support if it keeps failing.";

export interface IngestOptions {
  /** True on the job's last attempt: a failure then marks the source as failed. */
  finalAttempt: boolean;
}

export async function ingestSource(
  ctx: Pick<AppContext, "db" | "storage" | "embedder" | "logger">,
  job: { orgId: string; sourceId: string },
  options: IngestOptions = { finalAttempt: true },
): Promise<void> {
  const { db } = ctx;
  const where = and(eq(schema.source.id, job.sourceId), eq(schema.source.orgId, job.orgId));
  const [source] = await db.select().from(schema.source).where(where);
  if (!source) return; // Deleted before the job ran.

  await db.update(schema.source).set({ status: "processing", error: null }).where(where);
  try {
    let text: string;
    if (source.type === "text") {
      text = source.content ?? "";
    } else {
      const kind = source.mime ? KIND_BY_MIME[source.mime] : undefined;
      if (!kind || !source.storageKey)
        throw new PermanentIngestError("This file type is not supported.");
      text = await extractText(kind, await ctx.storage.get(source.storageKey));
    }

    const chunks = chunkText(cleanText(text));
    if (chunks.length === 0) throw new PermanentIngestError("This source has no text to use.");
    // The title goes into each embedding, so a chunk is found by its section name too.
    const vectors = await ctx.embedder.embedPassages(
      chunks.map((c) => `${source.title}\n${c.content}`),
    );

    await db.transaction(async (tx) => {
      await tx.delete(schema.chunk).where(eq(schema.chunk.sourceId, source.id));
      await tx.insert(schema.chunk).values(
        chunks.map((c, position) => ({
          orgId: source.orgId,
          botId: source.botId,
          sourceId: source.id,
          position,
          content: c.content,
          tokenCount: c.tokenCount,
          embedding: vectors[position]!,
          embeddingModel: ctx.embedder.model,
        })),
      );
      await tx.update(schema.source).set({ status: "ready", error: null }).where(where);
    });
    ctx.logger.info({ sourceId: source.id, chunks: chunks.length }, "source ingested");
  } catch (error) {
    const permanent = error instanceof PermanentIngestError;
    if (permanent || options.finalAttempt) {
      await db
        .update(schema.source)
        .set({ status: "failed", error: permanent ? error.message : GENERIC_FAILURE })
        .where(where);
      ctx.logger.warn(
        { sourceId: source.id, err: permanent ? error.message : error },
        "source failed",
      );
      if (permanent) return;
    } else {
      await db.update(schema.source).set({ status: "pending" }).where(where);
    }
    throw error;
  }
}
