import {
  type AiEnv,
  type AiProviderName,
  DEFAULT_MODELS,
  providerForModel,
} from "@support-desk/shared";
import { createAnthropicProvider } from "./anthropic.ts";
import { createCloudflareProvider } from "./cloudflare.ts";
import { createFakeProvider } from "./fake.ts";
import { createGeminiProvider } from "./gemini.ts";
import type { ChatProvider } from "./provider.ts";
import { withBackup, withRetries } from "./resilience.ts";

export type { AnswerEvent, AnswerRequest, AnswerResult, ChatProvider } from "./provider.ts";
export { buildSystemPrompt } from "./prompt.ts";
export { SUPPORT_TOOLS } from "./tools.ts";
export { providerForModel };

type ProviderEnv = Pick<
  AiEnv,
  "GEMINI_API_KEY" | "ANTHROPIC_API_KEY" | "CLOUDFLARE_ACCOUNT_ID" | "CLOUDFLARE_AI_TOKEN"
>;

export function createProvider(
  name: AiProviderName,
  env: ProviderEnv,
  model = DEFAULT_MODELS[name],
): ChatProvider {
  switch (name) {
    case "anthropic":
      // The Anthropic SDK retries on its own.
      return createAnthropicProvider({ model, apiKey: env.ANTHROPIC_API_KEY });
    case "gemini":
      return withRetries(createGeminiProvider({ model, apiKey: env.GEMINI_API_KEY }));
    case "cloudflare":
      return withRetries(
        createCloudflareProvider({
          model,
          accountId: env.CLOUDFLARE_ACCOUNT_ID ?? "",
          apiToken: env.CLOUDFLARE_AI_TOKEN ?? "",
        }),
      );
    case "fake":
      return createFakeProvider(model);
  }
}

/** The configured provider (AI_PROVIDER / AI_MODEL), with AI_BACKUP_PROVIDER behind it. */
export function createChatProvider(env: AiEnv): ChatProvider {
  const primary = createProvider(env.AI_PROVIDER, env, env.AI_MODEL);
  if (!env.AI_BACKUP_PROVIDER) return primary;
  return withBackup(primary, createProvider(env.AI_BACKUP_PROVIDER, env));
}

/**
 * Picks the provider for each bot: the bot's own `model` setting when it has one, else the
 * platform default. Built once per model and reused.
 */
export function createProviderRegistry(env: AiEnv) {
  const platformDefault = createChatProvider(env);
  const byModel = new Map<string, ChatProvider>();
  return {
    forModel(model: string | null): ChatProvider {
      if (!model) return platformDefault;
      let provider = byModel.get(model);
      if (!provider) {
        const primary = createProvider(providerForModel(model), env, model);
        provider =
          env.AI_BACKUP_PROVIDER && env.AI_BACKUP_PROVIDER !== primary.name
            ? withBackup(primary, createProvider(env.AI_BACKUP_PROVIDER, env))
            : primary;
        byModel.set(model, provider);
      }
      return provider;
    },
  };
}

export type ProviderRegistry = ReturnType<typeof createProviderRegistry>;
