import { schema } from "@support-desk/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBusiness, createTestContext, type TestContext } from "./context.ts";

describe("knowledge: sources, ingestion and search", () => {
  let t: TestContext;
  let business: Awaited<ReturnType<typeof createBusiness>>;

  beforeAll(async () => {
    t = await createTestContext();
    business = await createBusiness(t, "bakery");
  });

  afterAll(async () => {
    await t.close();
  });

  it("an uploaded text file becomes searchable chunks", async () => {
    const file = Buffer.from(
      "# Opening hours\n\nWe open at 7am Monday to Friday and 8am on Saturday. We are closed on Sunday.\n\n# Delivery\n\nDelivery costs 5 dollars within 10 km.",
    );
    const res = await business.owner.agent
      .post("/api/v1/sources")
      .set("Origin", "http://app.test")
      .attach("file", file, "faq.md");
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      title: "faq.md",
      status: "ready",
      type: "file",
      mime: "text/markdown",
    });
    expect(res.body.chunkCount).toBeGreaterThan(0);
    expect(t.storage.files.size).toBe(1);

    const search = await business.owner.post("/api/v1/search-test", {
      question: "When do you open on Saturday?",
    });
    expect(search.status).toBe(200);
    expect(search.body.hits[0].content).toContain("8am on Saturday");
  });

  it("refuses files whose content does not match an allowed type", async () => {
    const fakePdf = Buffer.from("MZ\x90\x00 this is really a program");
    const res = await business.owner.agent
      .post("/api/v1/sources")
      .set("Origin", "http://app.test")
      .attach("file", fakePdf, "menu.pdf");
    expect(res.status).toBe(415);
    expect(res.body.error.code).toBe("unsupported_file");
  });

  it("refuses files over 10 MB", async () => {
    const big = Buffer.alloc(10 * 1024 * 1024 + 1, "a");
    const res = await business.owner.agent
      .post("/api/v1/sources")
      .set("Origin", "http://app.test")
      .attach("file", big, "big.txt");
    expect(res.status).toBe(413);
  });

  it("a typed FAQ entry is a text source; saving the same title replaces it", async () => {
    const first = await business.owner.post("/api/v1/sources", {
      title: "Gluten-free bread",
      content: "Gluten-free loaves are baked on Thursdays.",
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ type: "text", status: "ready", chunkCount: 1 });

    const second = await business.owner.post("/api/v1/sources", {
      title: "Gluten-free bread",
      content: "Gluten-free loaves are baked on Thursdays and Saturdays.",
    });
    expect(second.body.id).toBe(first.body.id);
    const listed = (await business.owner.get("/api/v1/sources")).body.items.find(
      (s: { id: string }) => s.id === first.body.id,
    );
    expect(listed.chunkCount).toBe(1);
    const chunks = await t.ctx.db
      .select()
      .from(schema.chunk)
      .where(eq(schema.chunk.sourceId, first.body.id));
    expect(chunks.map((c) => c.content)).toEqual([
      "Gluten-free loaves are baked on Thursdays and Saturdays.",
    ]);
  });

  it("marks a source failed with a plain message when it has no usable text", async () => {
    const res = await business.owner.agent
      .post("/api/v1/sources")
      .set("Origin", "http://app.test")
      .attach("file", Buffer.from("   \n  "), "empty.txt");
    expect(res.status).toBe(201);
    expect(res.body.status).toBe("failed");
    expect(res.body.error).toBe("This file has no readable text.");

    const retry = await business.owner.post(`/api/v1/sources/${res.body.id}/reprocess`);
    expect(retry.body.status).toBe("failed");
  });

  it("deleting a source deletes its chunks and its stored file", async () => {
    const list = await business.owner.get("/api/v1/sources");
    const file = list.body.items.find((s: { title: string }) => s.title === "faq.md");
    const res = await business.owner.delete(`/api/v1/sources/${file.id}`);
    expect(res.status).toBe(204);
    const chunks = await t.ctx.db
      .select()
      .from(schema.chunk)
      .where(eq(schema.chunk.sourceId, file.id));
    expect(chunks).toEqual([]);
    expect(t.storage.files.size).toBe(1); // empty.txt is still there
    expect((await business.owner.get(`/api/v1/sources/${file.id}`)).status).toBe(404);
  });
});
