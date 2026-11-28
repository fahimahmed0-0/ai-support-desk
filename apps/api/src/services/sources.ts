import { createHash, randomUUID } from "node:crypto";
import { schema } from "@support-desk/db";
import { type SourceDto, STORAGE_QUOTA_BYTES } from "@support-desk/shared";
import { and, count, desc, eq, ne, sql, sum } from "drizzle-orm";
import type { AppContext } from "../context.ts";
import { detectUploadKind, MIME_TYPES } from "../lib/file-type.ts";
import { HttpError } from "../middleware/errors.ts";

type SourceRow = typeof schema.source.$inferSelect;

function toSourceDto(row: SourceRow, chunkCount: number): SourceDto {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    status: row.status,
    error: row.error,
    chunkCount,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listSources(ctx: AppContext, orgId: string): Promise<SourceDto[]> {
  const rows = await ctx.db
    .select({
      source: schema.source,
      // Written out in full: inside sql``, drizzle drops the table name from column references.
      chunks: sql<number>`(select count(*)::int from chunk c where c.source_id = source.id)`,
    })
    .from(schema.source)
    .where(eq(schema.source.orgId, orgId))
    .orderBy(desc(schema.source.updatedAt));
  return rows.map((r) => toSourceDto(r.source, r.chunks));
}

async function getSourceRow(ctx: AppContext, orgId: string, id: string): Promise<SourceRow> {
  const [row] = await ctx.db
    .select()
    .from(schema.source)
    .where(and(eq(schema.source.id, id), eq(schema.source.orgId, orgId)));
  if (!row) throw new HttpError(404, "source_not_found", "Source not found");
  return row;
}

export async function getSource(ctx: AppContext, orgId: string, id: string): Promise<SourceDto> {
  const row = await getSourceRow(ctx, orgId, id);
  const [c] = await ctx.db
    .select({ n: count() })
    .from(schema.chunk)
    .where(eq(schema.chunk.sourceId, id));
  return toSourceDto(row, c?.n ?? 0);
}

async function usedStorage(ctx: AppContext, orgId: string, exceptId?: string): Promise<number> {
  const [row] = await ctx.db
    .select({ total: sum(schema.source.sizeBytes) })
    .from(schema.source)
    .where(
      exceptId
        ? and(eq(schema.source.orgId, orgId), ne(schema.source.id, exceptId))
        : eq(schema.source.orgId, orgId),
    );
  return Number(row?.total ?? 0);
}

async function assertStorageQuota(
  ctx: AppContext,
  orgId: string,
  sizeBytes: number,
  exceptId?: string,
): Promise<void> {
  if ((await usedStorage(ctx, orgId, exceptId)) + sizeBytes > STORAGE_QUOTA_BYTES) {
    throw new HttpError(
      413,
      "storage_full",
      "This business has used its 50 MB of document storage",
    );
  }
}

async function findByTitle(ctx: AppContext, orgId: string, botId: string, title: string) {
  const [row] = await ctx.db
    .select()
    .from(schema.source)
    .where(
      and(
        eq(schema.source.orgId, orgId),
        eq(schema.source.botId, botId),
        eq(schema.source.title, title),
      ),
    );
  return row;
}

export interface UploadArgs {
  orgId: string;
  botId: string;
  filename: string;
  buffer: Buffer;
}

/** Stores an uploaded file and queues it for reading. A file with the same name replaces the old one. */
export async function addFileSource(ctx: AppContext, args: UploadArgs): Promise<SourceDto> {
  const kind = detectUploadKind(args.buffer, args.filename);
  if (!kind) {
    throw new HttpError(
      415,
      "unsupported_file",
      "Upload a PDF, Word (.docx), text (.txt) or Markdown (.md) file",
    );
  }
  const title = args.filename.replace(/[\\/]/g, "_").slice(0, 200);
  const existing = await findByTitle(ctx, args.orgId, args.botId, title);
  await assertStorageQuota(ctx, args.orgId, args.buffer.length, existing?.id);

  const sourceId = existing?.id ?? randomUUID();
  const storageKey = `${args.orgId}/${sourceId}/${randomUUID()}`;
  await ctx.storage.put(storageKey, args.buffer, MIME_TYPES[kind]);
  const values = {
    type: "file" as const,
    title,
    storageKey,
    content: null,
    mime: MIME_TYPES[kind],
    sizeBytes: args.buffer.length,
    checksum: createHash("sha256").update(args.buffer).digest("hex"),
    status: "pending" as const,
    error: null,
  };
  let row: SourceRow;
  try {
    if (existing) {
      [row] = (await ctx.db
        .update(schema.source)
        .set(values)
        .where(eq(schema.source.id, existing.id))
        .returning()) as [SourceRow];
    } else {
      [row] = (await ctx.db
        .insert(schema.source)
        .values({ id: sourceId, orgId: args.orgId, botId: args.botId, ...values })
        .returning()) as [SourceRow];
    }
  } catch (error) {
    await ctx.storage.delete(storageKey).catch(() => {});
    throw error;
  }
  if (existing?.storageKey) await ctx.storage.delete(existing.storageKey);
  await ctx.jobs.send("ingest-source", { orgId: args.orgId, sourceId: row.id });
  return getSource(ctx, args.orgId, row.id);
}

/** A typed FAQ entry. Saving the same title again replaces the old answer. */
export async function addTextSource(
  ctx: AppContext,
  args: { orgId: string; botId: string; title: string; content: string },
): Promise<SourceDto> {
  const existing = await findByTitle(ctx, args.orgId, args.botId, args.title);
  const sizeBytes = Buffer.byteLength(args.content);
  await assertStorageQuota(ctx, args.orgId, sizeBytes, existing?.id);
  const values = {
    type: "text" as const,
    title: args.title,
    content: args.content,
    storageKey: null,
    mime: null,
    sizeBytes,
    checksum: createHash("sha256").update(args.content).digest("hex"),
    status: "pending" as const,
    error: null,
  };
  const [row] = existing
    ? await ctx.db
        .update(schema.source)
        .set(values)
        .where(eq(schema.source.id, existing.id))
        .returning()
    : await ctx.db
        .insert(schema.source)
        .values({ orgId: args.orgId, botId: args.botId, ...values })
        .returning();
  if (existing?.storageKey) await ctx.storage.delete(existing.storageKey);
  await ctx.jobs.send("ingest-source", { orgId: args.orgId, sourceId: row!.id });
  return getSource(ctx, args.orgId, row!.id);
}

export async function deleteSource(ctx: AppContext, orgId: string, id: string): Promise<SourceRow> {
  const row = await getSourceRow(ctx, orgId, id);
  // Chunks go with the row (ON DELETE CASCADE); the stored file is removed here.
  await ctx.db.delete(schema.source).where(eq(schema.source.id, row.id));
  if (row.storageKey) await ctx.storage.delete(row.storageKey);
  return row;
}

export async function reprocessSource(
  ctx: AppContext,
  orgId: string,
  id: string,
): Promise<SourceDto> {
  const row = await getSourceRow(ctx, orgId, id);
  await ctx.db
    .update(schema.source)
    .set({ status: "pending", error: null })
    .where(eq(schema.source.id, row.id));
  await ctx.jobs.send("ingest-source", { orgId, sourceId: row.id });
  return getSource(ctx, orgId, row.id);
}
