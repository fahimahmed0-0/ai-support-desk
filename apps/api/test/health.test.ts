import type { Database } from "@support-desk/db";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.ts";
import { createTestContext, type TestContext } from "./context.ts";

describe("health endpoints", () => {
  let t: TestContext;

  beforeAll(async () => {
    t = await createTestContext();
  });

  afterAll(async () => {
    await t.close();
  });

  it("GET /health and /api/health answer without touching the database", async () => {
    for (const path of ["/health", "/api/health"]) {
      const res = await request(t.app).get(path);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: "ok" });
      expect(res.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("GET /ready and /api/ready are 200 when the database answers", async () => {
    for (const path of ["/ready", "/api/ready"]) {
      const res = await request(t.app).get(path);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ status: "ready" });
    }
  });

  it("GET /ready is 503 with the standard error shape when the database is down", async () => {
    const brokenDb = {
      execute: async () => {
        throw new Error("connection refused");
      },
    } as unknown as Database;
    const res = await request(createApp({ ...t.ctx, db: brokenDb })).get("/ready");
    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: { code: "not_ready", message: "Database is not answering" },
    });
  });

  it("unknown routes get a 404 in the standard error shape and keep a valid incoming request ID", async () => {
    const res = await request(t.app).get("/nope").set("X-Request-Id", "trace-12345678");
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
    expect(res.headers["x-request-id"]).toBe("trace-12345678");
  });

  it("sets security headers", async () => {
    const res = await request(t.app).get("/health");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-powered-by"]).toBeUndefined();
  });
});
