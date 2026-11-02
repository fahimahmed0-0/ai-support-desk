// Emails to the business's staff. Visitor details go only to that business's own staff.
import { type Database, schema } from "@support-desk/db";
import type { MemberRole } from "@support-desk/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { AppContext } from "../context.ts";

export async function staffEmails(
  db: Database,
  orgId: string,
  roles: MemberRole[] = ["owner", "admin", "agent"],
): Promise<string[]> {
  const rows = await db
    .select({ email: schema.user.email })
    .from(schema.member)
    .innerJoin(schema.user, eq(schema.user.id, schema.member.userId))
    .where(and(eq(schema.member.organizationId, orgId), inArray(schema.member.role, roles)));
  return rows.map((r) => r.email);
}

export async function notifyNewLead(
  ctx: AppContext,
  orgId: string,
  lead: {
    name: string;
    phone?: string | null;
    email?: string | null;
    preferredTime?: string | null;
    note?: string | null;
  },
): Promise<void> {
  const lines = [
    `Name: ${lead.name}`,
    lead.phone ? `Phone: ${lead.phone}` : null,
    lead.email ? `Email: ${lead.email}` : null,
    lead.preferredTime ? `Best time: ${lead.preferredTime}` : null,
    lead.note ? `Note: ${lead.note}` : null,
    "",
    `See all leads: ${ctx.env.APP_URL}/leads`,
  ].filter((l) => l !== null);
  await ctx.mailer.send({
    to: await staffEmails(ctx.db, orgId, ["owner", "admin"]),
    subject: `New lead from your website: ${lead.name}`,
    text: lines.join("\n"),
  });
}

export async function notifyHandoff(
  ctx: AppContext,
  orgId: string,
  conversationId: string,
  reason: string,
): Promise<void> {
  await ctx.mailer.send({
    to: await staffEmails(ctx.db, orgId),
    subject: "A visitor is waiting for a person",
    text: `Reason: ${reason}\n\nOpen the chat: ${ctx.env.APP_URL}/inbox/${conversationId}`,
  });
}

export async function notifyCapAlert(
  ctx: AppContext,
  orgId: string,
  used: number,
  cap: number,
): Promise<void> {
  await ctx.mailer.send({
    to: await staffEmails(ctx.db, orgId, ["owner"]),
    subject: `Your assistant has used ${used} of its ${cap} answers today`,
    text: `Your website assistant has answered ${used} questions today, ${Math.round((used / cap) * 100)}% of its daily limit of ${cap}. When it reaches the limit, visitors are asked to leave their details instead.\n\nChange the limit: ${ctx.env.APP_URL}/settings`,
  });
}
