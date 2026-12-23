import { AI_PROVIDERS, isAiProviderId, type AiEnvInfo, type AiProviderId } from "./types";

/** Server-side env key fallbacks, most specific first. */
export const ENV_KEYS: Record<AiProviderId, string[]> = {
  openai: ["OPENAI_API_KEY", "LLM_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY", "LLM_API_KEY"],
  google: ["GEMINI_API_KEY", "GOOGLE_API_KEY", "LLM_API_KEY"],
  "openai-compatible": ["LLM_API_KEY"],
};

export const env = (name: string) => (process.env[name] ?? "").trim();

/** Non-secret info about server env defaults, returned by GET /api/ai/config. */
export function getAiEnvInfo(): AiEnvInfo {
  const envKeys = {} as Record<AiProviderId, boolean>;
  for (const p of AI_PROVIDERS) envKeys[p] = ENV_KEYS[p].some((k) => env(k) !== "");
  const providerEnv = env("LLM_PROVIDER");
  return {
    defaultProvider: isAiProviderId(providerEnv) ? providerEnv : undefined,
    defaultModel: env("LLM_MODEL") || undefined,
    defaultBaseUrl: env("LLM_BASE_URL") || undefined,
    envKeys,
  };
}
