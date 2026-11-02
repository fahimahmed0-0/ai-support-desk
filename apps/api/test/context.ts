// A complete AppContext for integration tests: in-memory PostgreSQL, fake AI, hash
// embeddings, files and emails kept in memory, and jobs that run inside the request.
import type { IncomingMessage } from "node:http";
import { type DbHandle, schema } from "@support-desk/db";
import { createTestDb } from "@support-desk/db/testing";
import { parseEnv, serverEnvSchema } from "@support-desk/shared";
import { eq } from "drizzle-orm";
import { pino } from "pino";
import request from "supertest";
import type TestAgent from "supertest/lib/agent.js";
import { createHashEmbedder } from "../src/ai/embeddings.ts";
import { createProviderRegistry } from "../src/ai/index.ts";
import { createApp } from "../src/app.ts";
import { createAuth } from "../src/auth.ts";
import type { AppContext } from "../src/context.ts";
import { createInlineQueue, type JobHandlers } from "../src/lib/jobs.ts";
import { createMemoryMailer } from "../src/lib/mailer.ts";
import { createMemoryRateLimiter } from "../src/lib/rate-limit.ts";
import { createMemoryStorage } from "../src/lib/storage.ts";
import { ingestSource } from "../src/services/ingestion.ts";
import { deleteExpiredConversations } from "../src/services/retention.ts";
import { resetDemo } from "../src/services/demo.ts";

export const APP_URL = "http://app.test";
export const SITE = "https://shop.example.com";
/** The widget runs in a frame page served by the API, so its requests come from here. */
export const API_URL = "http://api.test";
export const WIDGET_URL = "http://widget.test";
export const PASSWORD = "correct-horse-battery";

export interface TestContext {
  ctx: AppContext;
  handle: DbHandle;
  app: ReturnType<typeof createApp>;
  mailer: ReturnType<typeof createMemoryMailer>;
  storage: ReturnType<typeof createMemoryStorage>;
  setNow: (date: Date) => void;
  close: () => Promise<void>;
}

export async function createTestContext(
  overrides: Record<string, string> = {},
): Promise<TestContext> {
  const env = parseEnv(serverEnvSchema, {
    NODE_ENV: "test",
    DATABASE_URL: "pglite:memory",
    AI_PROVIDER: "fake",
    EMBEDDING_MODEL: "hash",
    APP_URL,
    API_URL,
    WIDGET_URL,
    LOG_LEVEL: "fatal",
    ...overrides,
  });
  const handle = await createTestDb();
  const mailer = createMemoryMailer();
  const storage = createMemoryStorage();
  let now = new Date();
  const ctx = {
    env,
    db: handle.db,
    logger: pino({ level: "silent" }),
    auth: createAuth({ db: handle.db, env, mailer, storage }),
    ai: createProviderRegistry(env),
    embedder: createHashEmbedder(),
    storage,
    mailer,
    limiter: createMemoryRateLimiter(),
    now: () => now,
  } as Omit<AppContext, "jobs"> as AppContext;
  const handlers: JobHandlers = {
    "ingest-source": (data) => ingestSource(ctx, data),
    "retention-cleanup": async () => void (await deleteExpiredConversations(ctx)),
    "demo-reset": () => resetDemo(ctx),
  };
  ctx.jobs = createInlineQueue(() => handlers);
  return {
    ctx,
    handle,
    app: createApp(ctx),
    mailer,
    storage,
    setNow: (date) => {
      now = date;
    },
    close: () => handle.close(),
  };
}

/** A logged-in dashboard user. Every request carries the dashboard's Origin. */
export class DashboardClient {
  readonly agent: TestAgent;

  constructor(app: TestContext["app"]) {
    this.agent = request.agent(app);
  }

  get(path: string) {
    return this.agent.get(path).set("Origin", APP_URL);
  }
  post(path: string, body?: object) {
    return this.agent
      .post(path)
      .set("Origin", APP_URL)
      .send(body ?? {});
  }
  patch(path: string, body: object) {
    return this.agent.patch(path).set("Origin", APP_URL).send(body);
  }
  delete(path: string) {
    return this.agent.delete(path).set("Origin", APP_URL);
  }
}

export async function signUp(
  t: TestContext,
  email: string,
  name = "Test User",
): Promise<DashboardClient> {
  const client = new DashboardClient(t.app);
  const res = await client.post("/api/auth/sign-up/email", { email, password: PASSWORD, name });
  if (res.status !== 200) throw new Error(`sign-up failed: ${res.status} ${res.text}`);
  return client;
}

/** Signs up an owner, creates their business and returns its bot, made live for SITE. */
export async function createBusiness(t: TestContext, slug: string) {
  const owner = await signUp(t, `owner@${slug}.test`, `${slug} owner`);
  const res = await owner.post("/api/auth/organization/create", { name: slug, slug });
  if (res.status !== 200) throw new Error(`create business failed: ${res.status} ${res.text}`);
  const orgId = res.body.id as string;
  const bot = await owner.patch("/api/v1/bot", { isLive: true, allowedOrigins: [SITE] });
  if (bot.status !== 200) throw new Error(`bot update failed: ${bot.status} ${bot.text}`);
  return { owner, orgId, publicKey: bot.body.publicKey as string, botId: bot.body.id as string };
}

/** Adds an existing user to a business with a role, as an accepted invite would. */
export async function addMember(
  t: TestContext,
  orgId: string,
  email: string,
  role: "admin" | "agent",
) {
  const client = await signUp(t, email);
  const [user] = await t.ctx.db.select().from(schema.user).where(eq(schema.user.email, email));
  await t.ctx.db.insert(schema.member).values({ organizationId: orgId, userId: user!.id, role });
  return client;
}

export function parseSse(text: string): Array<Record<string, unknown> & { type: string }> {
  return text
    .split("\n\n")
    .map((block) => block.trim())
    .filter((block) => block.startsWith("data:"))
    .map((block) => JSON.parse(block.slice(5).trim()));
}

/** Reads a streamed (SSE) response body as text. */
export function sseText(res: request.Response, done: (err: Error | null, body: unknown) => void) {
  const stream = res as unknown as IncomingMessage;
  let data = "";
  stream.setEncoding("utf8");
  stream.on("data", (chunk: string) => (data += chunk));
  stream.on("end", () => done(null, data));
}

/** The widget frame: starts a chat and sends messages with the chat's token. */
export class WidgetClient {
  conversationId = "";
  token = "";

  constructor(
    private readonly app: TestContext["app"],
    private readonly publicKey: string,
    private readonly origin = API_URL,
  ) {}

  config() {
    return request(this.app)
      .get(`/public/v1/bots/${this.publicKey}/config`)
      .set("Origin", this.origin);
  }

  async start(visitorId = "visitor-12345678") {
    const res = await request(this.app)
      .post(`/public/v1/bots/${this.publicKey}/conversations`)
      .set("Origin", this.origin)
      .send({ visitorId, pageUrl: `${SITE}/contact` });
    if (res.status === 201) {
      this.conversationId = res.body.conversationId;
      this.token = res.body.token;
    }
    return res;
  }

  async send(message: string) {
    const res = await request(this.app)
      .post(`/public/v1/conversations/${this.conversationId}/messages`)
      .set("Origin", this.origin)
      .set("Authorization", `Bearer ${this.token}`)
      .send({ message })
      .buffer(true)
      .parse(sseText);
    return {
      status: res.status,
      events: res.status === 200 ? parseSse(res.body as string) : [],
      res,
    };
  }

  poll(after?: string) {
    return request(this.app)
      .get(
        `/public/v1/conversations/${this.conversationId}/messages${after ? `?after=${encodeURIComponent(after)}` : ""}`,
      )
      .set("Origin", this.origin)
      .set("Authorization", `Bearer ${this.token}`);
  }

  handoff() {
    return request(this.app)
      .post(`/public/v1/conversations/${this.conversationId}/handoff`)
      .set("Origin", this.origin)
      .set("Authorization", `Bearer ${this.token}`);
  }

  rate(rating: 1 | -1) {
    return request(this.app)
      .post(`/public/v1/conversations/${this.conversationId}/rating`)
      .set("Origin", this.origin)
      .set("Authorization", `Bearer ${this.token}`)
      .send({ rating });
  }

  rateAnswer(messageId: string, rating: 1 | -1) {
    return request(this.app)
      .post(`/public/v1/conversations/${this.conversationId}/messages/${messageId}/rating`)
      .set("Origin", this.origin)
      .set("Authorization", `Bearer ${this.token}`)
      .send({ rating });
  }

  contact(body: { email: string; name?: string }) {
    return request(this.app)
      .post(`/public/v1/conversations/${this.conversationId}/contact`)
      .set("Origin", this.origin)
      .set("Authorization", `Bearer ${this.token}`)
      .send(body);
  }
}
