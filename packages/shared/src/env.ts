import { z } from "zod";
import { AI_PROVIDERS, EMBEDDING_MODELS } from "./ai.ts";

const optionalString = z
  .string()
  .optional()
  .transform((value) => (value ? value : undefined));

// Only for development: production must set its own secrets (checked below).
const DEV_SECRET = "dev-only-secret-not-for-production-0000";

const aiShape = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  AI_PROVIDER: z.enum(AI_PROVIDERS).default("gemini"),
  AI_MODEL: optionalString,
  AI_BACKUP_PROVIDER: z
    .union([z.enum(AI_PROVIDERS), z.literal("")])
    .optional()
    .transform((value) => (value ? value : undefined)),
  GEMINI_API_KEY: optionalString,
  ANTHROPIC_API_KEY: optionalString,
  CLOUDFLARE_ACCOUNT_ID: optionalString,
  CLOUDFLARE_AI_TOKEN: optionalString,
  EMBEDDING_MODEL: z.enum(EMBEDDING_MODELS).default("Xenova/bge-small-en-v1.5"),
};

const serverShape = {
  ...aiShape,
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),
  // postgres://… for a real server, or pglite:<folder> / pglite:memory for the
  // zero-install local database (runs inside the API process).
  DATABASE_URL: z
    .string()
    .refine(
      (v) => /^(postgres(ql)?:\/\/|pglite:)/.test(v),
      "must start with postgres:// or pglite:",
    ),
  APP_URL: z.url().default("http://localhost:5173"),
  API_URL: z.url().default("http://localhost:4000"),
  WIDGET_URL: z.url().default("http://localhost:5174"),
  BETTER_AUTH_SECRET: z.string().min(32).default(DEV_SECRET),
  BETTER_AUTH_URL: optionalString,
  CONVERSATION_TOKEN_SECRET: z.string().min(32).default(DEV_SECRET),
  // Uploaded files: S3-compatible storage (Cloudflare R2) when S3_BUCKET is set, else a folder.
  STORAGE_DIR: z.string().default(".data/uploads"),
  S3_ENDPOINT: optionalString,
  S3_BUCKET: optionalString,
  S3_ACCESS_KEY_ID: optionalString,
  S3_SECRET_ACCESS_KEY: optionalString,
  // Email: Resend when the key is set, else printed to the console.
  RESEND_API_KEY: optionalString,
  EMAIL_FROM: z.string().default("Support Desk <no-reply@example.com>"),
  SENTRY_DSN: optionalString,
  // Runs the job worker inside the API process. Always on with pglite.
  RUN_WORKER_IN_PROCESS: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  // Cloudflare Turnstile, switched on when both are set (spam protection for new chats).
  TURNSTILE_SITE_KEY: optionalString,
  TURNSTILE_SECRET_KEY: optionalString,
  DEMO_GUEST_EMAIL: z.email().default("guest@demo.example.com"),
  DEMO_GUEST_PASSWORD: z.string().min(10).default("guest-demo-password"),
  // Creates the demo businesses when the worker starts and none exist (free hosting,
  // where nobody runs `pnpm demo:seed`).
  DEMO_SEED_ON_START: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  // Locks down public sign-ups and prevents raising bot caps on public demo deployments.
  DEMO_MODE: z
    .enum(["true", "false"])
    .optional()
    .transform((v) => v === "true"),
  // How many proxies sit in front of the API, so rate limits see the visitor's address.
  // 1 behind Render; 2 when the dashboard's host (Vercel) forwards /api to Render.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(1),
};

type AiFields = z.infer<z.ZodObject<typeof aiShape>>;

function checkProviderKeys(env: AiFields, ctx: z.RefinementCtx): void {
  for (const provider of [env.AI_PROVIDER, env.AI_BACKUP_PROVIDER]) {
    if (provider === "gemini" && !env.GEMINI_API_KEY) {
      ctx.addIssue({ code: "custom", path: ["GEMINI_API_KEY"], message: "required for gemini" });
    }
    if (provider === "anthropic" && !env.ANTHROPIC_API_KEY) {
      ctx.addIssue({
        code: "custom",
        path: ["ANTHROPIC_API_KEY"],
        message: "required for anthropic",
      });
    }
    if (provider === "cloudflare" && (!env.CLOUDFLARE_ACCOUNT_ID || !env.CLOUDFLARE_AI_TOKEN)) {
      ctx.addIssue({
        code: "custom",
        path: ["CLOUDFLARE_AI_TOKEN"],
        message: "CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_AI_TOKEN are required for cloudflare",
      });
    }
    if (provider === "fake" && env.NODE_ENV === "production") {
      ctx.addIssue({ code: "custom", path: ["AI_PROVIDER"], message: "fake is for development" });
    }
  }
  if (env.AI_BACKUP_PROVIDER && env.AI_BACKUP_PROVIDER === env.AI_PROVIDER) {
    ctx.addIssue({
      code: "custom",
      path: ["AI_BACKUP_PROVIDER"],
      message: "must differ from AI_PROVIDER",
    });
  }
  if (env.EMBEDDING_MODEL === "hash" && env.NODE_ENV === "production") {
    ctx.addIssue({ code: "custom", path: ["EMBEDDING_MODEL"], message: "hash is for tests" });
  }
}

type ServerFields = z.infer<z.ZodObject<typeof serverShape>>;

function checkServer(env: ServerFields, ctx: z.RefinementCtx): void {
  checkProviderKeys(env, ctx);
  if (env.NODE_ENV !== "production") return;
  for (const key of ["BETTER_AUTH_SECRET", "CONVERSATION_TOKEN_SECRET"] as const) {
    if (env[key] === DEV_SECRET) {
      ctx.addIssue({ code: "custom", path: [key], message: "set a real secret in production" });
    }
  }
  if (env.DATABASE_URL.startsWith("pglite:")) {
    ctx.addIssue({
      code: "custom",
      path: ["DATABASE_URL"],
      message: "use PostgreSQL in production",
    });
  }
}

/** Settings for the AI module alone (used by scripts that need no database). */
export const aiEnvSchema = z.object(aiShape).superRefine(checkProviderKeys);
export const serverEnvSchema = z.object(serverShape).superRefine(checkServer);

export type AiEnv = z.infer<typeof aiEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;

/** Parses environment variables, listing every problem at once instead of failing on the first. */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined>,
): z.infer<T> {
  // "KEY=" in a .env file means "not set", so its default applies.
  const present = Object.fromEntries(Object.entries(source).filter(([, value]) => value !== ""));
  const result = schema.safeParse(present);
  if (!result.success) {
    const lines = result.error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`);
    throw new Error(`Invalid environment variables:\n${lines.join("\n")}`);
  }
  return result.data;
}
