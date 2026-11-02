import { schema } from "@support-desk/db";
import type { LeadDto, LeadStatus, Paged } from "@support-desk/shared";
import { and, asc, desc, eq, lt, or } from "drizzle-orm";
import type { z } from "zod";
import type { captureLeadInput } from "../ai/tools.ts";
import type { AppContext } from "../context.ts";
import { csvRow } from "../lib/csv.ts";
import { type Cursor, encodeCursor } from "../lib/paging.ts";
import { HttpError } from "../middleware/errors.ts";
import { notifyNewLead } from "./notify.ts";

type LeadRow = typeof schema.lead.$inferSelect;

export function toLeadDto(row: LeadRow): LeadDto {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    preferredTime: row.preferredTime,
    note: row.note,
    status: row.status,
    conversationId: row.conversationId,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Saves a lead from the capture_lead tool. The business comes from the conversation, never the AI. */
export async function createLead(
  ctx: AppContext,
  args: {
    orgId: string;
    botId: string;
    conversationId: string;
    input: z.infer<typeof captureLeadInput>;
  },
): Promise<LeadDto> {
  const [row] = await ctx.db
    .insert(schema.lead)
    .values({
      orgId: args.orgId,
      botId: args.botId,
      conversationId: args.conversationId,
      name: args.input.name,
      phone: args.input.phone ?? null,
      email: args.input.email ?? null,
      preferredTime: args.input.preferred_time ?? null,
      note: args.input.note ?? null,
    })
    .returning();
  await notifyNewLead(ctx, args.orgId, row!);
  return toLeadDto(row!);
}

export async function listLeads(
  ctx: AppContext,
  orgId: string,
  args: { status?: LeadStatus; cursor?: Cursor; limit: number },
): Promise<Paged<LeadDto>> {
  const l = schema.lead;
  const rows = await ctx.db
    .select()
    .from(l)
    .where(
      and(
        eq(l.orgId, orgId),
        args.status ? eq(l.status, args.status) : undefined,
        args.cursor
          ? or(
              lt(l.createdAt, new Date(args.cursor.t)),
              and(eq(l.createdAt, new Date(args.cursor.t)), lt(l.id, args.cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(l.createdAt), desc(l.id))
    .limit(args.limit + 1);
  const page = rows.slice(0, args.limit);
  const last = page.at(-1);
  return {
    items: page.map(toLeadDto),
    nextCursor:
      rows.length > args.limit && last
        ? encodeCursor({ t: last.createdAt.toISOString(), id: last.id })
        : null,
  };
}

export async function updateLeadStatus(
  ctx: AppContext,
  orgId: string,
  id: string,
  status: LeadStatus,
): Promise<LeadDto> {
  const [row] = await ctx.db
    .update(schema.lead)
    .set({ status })
    .where(and(eq(schema.lead.id, id), eq(schema.lead.orgId, orgId)))
    .returning();
  if (!row) throw new HttpError(404, "lead_not_found", "Lead not found");
  return toLeadDto(row);
}

export async function exportLeadsCsv(ctx: AppContext, orgId: string): Promise<string> {
  const rows = await ctx.db
    .select()
    .from(schema.lead)
    .where(eq(schema.lead.orgId, orgId))
    .orderBy(asc(schema.lead.createdAt));
  const header = csvRow(["Created", "Name", "Phone", "Email", "Best time", "Note", "Status"]);
  const lines = rows.map((r) =>
    csvRow([
      r.createdAt.toISOString(),
      r.name,
      r.phone,
      r.email,
      r.preferredTime,
      r.note,
      r.status,
    ]),
  );
  return `${[header, ...lines].join("\r\n")}\r\n`;
}
