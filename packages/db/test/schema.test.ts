import { EMBEDDING_DIMENSIONS } from "@support-desk/shared";
import { and, cosineDistance, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DbHandle } from "../src/index.ts";
import { bot, chunk, organization, source } from "../src/schema/index.ts";
import { createTestDb } from "../src/testing.ts";

// A unit vector pointing along one axis, so similarity results are predictable.
function axis(i: number): number[] {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  v[i] = 1;
  return v;
}

async function seedBusiness(handle: DbHandle, slug: string, texts: string[]) {
  const { db } = handle;
  const [org] = await db.insert(organization).values({ name: slug, slug }).returning();
  const [b] = await db
    .insert(bot)
    .values({ orgId: org!.id, name: `${slug} bot`, publicKey: `pk_${slug}` })
    .returning();
  const [s] = await db
    .insert(source)
    .values({ orgId: org!.id, botId: b!.id, type: "text", title: "FAQ", content: texts.join("\n") })
    .returning();
  await db.insert(chunk).values(
    texts.map((content, position) => ({
      orgId: org!.id,
      botId: b!.id,
      sourceId: s!.id,
      position,
      content,
      tokenCount: content.split(" ").length,
      embedding: axis(position),
      embeddingModel: "test",
    })),
  );
  return { orgId: org!.id, botId: b!.id };
}

describe("schema", () => {
  let handle: DbHandle;
  let bakery: { orgId: string; botId: string };
  let garage: { orgId: string; botId: string };

  beforeAll(async () => {
    handle = await createTestDb();
    bakery = await seedBusiness(handle, "bakery", [
      "We open at 7am every day",
      "Sourdough costs 6 dollars",
    ]);
    garage = await seedBusiness(handle, "garage", ["We open at 9am on weekdays"]);
  });

  afterAll(async () => {
    await handle.close();
  });

  it("finds the nearest chunk by vector similarity within one business", async () => {
    const distance = cosineDistance(chunk.embedding, axis(1));
    const rows = await handle.db
      .select({ content: chunk.content })
      .from(chunk)
      .where(and(eq(chunk.orgId, bakery.orgId), eq(chunk.botId, bakery.botId)))
      .orderBy(distance)
      .limit(1);
    expect(rows).toEqual([{ content: "Sourdough costs 6 dollars" }]);
  });

  it("fills the keyword search column automatically", async () => {
    const rows = await handle.db
      .select({ content: chunk.content })
      .from(chunk)
      .where(
        and(eq(chunk.orgId, garage.orgId), sql`${chunk.tsv} @@ plainto_tsquery('simple', 'open')`),
      );
    expect(rows).toEqual([{ content: "We open at 9am on weekdays" }]);
  });

  it("never returns another business's chunks when filtered by org_id", async () => {
    const rows = await handle.db
      .select({ orgId: chunk.orgId })
      .from(chunk)
      .where(eq(chunk.orgId, garage.orgId));
    expect(rows.length).toBe(1);
    expect(rows.every((r) => r.orgId === garage.orgId)).toBe(true);
  });

  it("deletes a business's bots and chunks when the business is deleted", async () => {
    await handle.db.delete(organization).where(eq(organization.id, garage.orgId));
    const remaining = await handle.db.select({ orgId: chunk.orgId }).from(chunk);
    expect(remaining.every((r) => r.orgId === bakery.orgId)).toBe(true);
    expect(remaining.length).toBe(2);
  });
});
