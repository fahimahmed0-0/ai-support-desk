// Demo mode: three fictional businesses with their documents, and a guest login that can
// open all three. The nightly job wipes and re-seeds the demo businesses only.
import { randomBytes } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { schema } from "@support-desk/db";
import { type BusinessHours, DEMO_DAILY_CAP } from "@support-desk/shared";
import { eq, like } from "drizzle-orm";
import { DEMO_OWNER_EMAIL } from "../auth.ts";
import type { AppContext } from "../context.ts";
import { getBot, updateBot } from "./bots.ts";
import { addTextSource } from "./sources.ts";

export const DEMO_DIR = fileURLToPath(new URL("../../../../demo/", import.meta.url));

export interface DemoBusiness {
  slug: string;
  name: string;
  tone: string;
  brandColor: string;
  welcomeMessage: string;
  launcherLabel: string;
  starterQuestions: string[];
  businessHours: BusinessHours;
}

export async function loadDemoBusinesses(): Promise<DemoBusiness[]> {
  return JSON.parse(
    await readFile(path.join(DEMO_DIR, "businesses.json"), "utf8"),
  ) as DemoBusiness[];
}

/** Each Markdown file is one document; its first "# " line is the title. */
export async function loadDemoDocuments(
  slug: string,
): Promise<Array<{ title: string; content: string }>> {
  const folder = path.join(DEMO_DIR, slug);
  const files = (await readdir(folder)).filter((f) => f.endsWith(".md")).sort();
  return Promise.all(
    files.map(async (file) => {
      const text = await readFile(path.join(folder, file), "utf8");
      const title = text.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? file.replace(/\.md$/, "");
      return { title, content: text.replace(/^#\s+.+\n+/, "").trim() };
    }),
  );
}

async function ensureUser(ctx: AppContext, email: string, name: string, password: string) {
  const [existing] = await ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
  if (existing) return existing;
  const { user } = await ctx.auth.api.signUpEmail({ body: { email, password, name } });
  return user;
}

async function demoOrganizations(ctx: AppContext) {
  return ctx.db
    .select({ id: schema.organization.id })
    .from(schema.organization)
    .where(like(schema.organization.metadata, '%"demo":true%'));
}

export async function hasDemoBusinesses(ctx: AppContext): Promise<boolean> {
  return (await demoOrganizations(ctx)).length > 0;
}

export async function seedDemo(ctx: AppContext): Promise<void> {
  const owner = await ensureUser(
    ctx,
    DEMO_OWNER_EMAIL,
    "Demo owner",
    randomBytes(24).toString("base64url"),
  );
  const guest = await ensureUser(
    ctx,
    ctx.env.DEMO_GUEST_EMAIL,
    "Guest",
    ctx.env.DEMO_GUEST_PASSWORD,
  );
  const allowedOrigins = [
    ...new Set([new URL(ctx.env.WIDGET_URL).origin, new URL(ctx.env.APP_URL).origin]),
  ];

  for (const business of await loadDemoBusinesses()) {
    const org = await ctx.auth.api.createOrganization({
      body: {
        name: business.name,
        slug: business.slug,
        userId: owner.id,
        metadata: { demo: true },
      },
    });
    if (!org) throw new Error(`Could not create demo business ${business.slug}`);
    await ctx.db
      .insert(schema.member)
      .values({ organizationId: org.id, userId: guest.id, role: "admin" });
    await updateBot(ctx.db, org.id, {
      name: `${business.name} assistant`,
      welcomeMessage: business.welcomeMessage,
      launcherLabel: business.launcherLabel,
      starterQuestions: business.starterQuestions,
      tone: business.tone,
      brandColor: business.brandColor,
      businessHours: business.businessHours,
      dailyMessageCap: DEMO_DAILY_CAP,
      allowedOrigins,
      isLive: true,
    });
    const bot = await getBot(ctx.db, org.id);
    for (const doc of await loadDemoDocuments(business.slug)) {
      await addTextSource(ctx, {
        orgId: org.id,
        botId: bot.id,
        title: doc.title,
        content: doc.content,
      });
    }
    ctx.logger.info({ business: business.slug }, "demo business seeded");
  }
}

/** Deletes the demo businesses (everything in them cascades) and seeds them again. */
export async function resetDemo(ctx: AppContext): Promise<void> {
  for (const org of await demoOrganizations(ctx)) {
    await ctx.storage.deletePrefix(`${org.id}/`);
    await ctx.db.delete(schema.organization).where(eq(schema.organization.id, org.id));
  }
  await seedDemo(ctx);
}
