import type { BimOp, RejectedOp } from "../bim/opTypes";

export type AiProviderId = "openai" | "anthropic" | "google" | "openai-compatible";

export const AI_PROVIDERS: AiProviderId[] = ["openai", "anthropic", "google", "openai-compatible"];

export function isAiProviderId(v: unknown): v is AiProviderId {
  return typeof v === "string" && (AI_PROVIDERS as string[]).includes(v);
}

export interface AiConfig {
  provider: AiProviderId;
  model: string;
  /** Base URL for OpenAI-compatible / local servers, or an override for the others. */
  baseUrl?: string;
  /** Sent per request; never logged or persisted on the server. */
  apiKey?: string;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiChatRequest {
  config: AiConfig;
  messages: ChatMessage[];
  context: string;
}

export interface AiChatResponse {
  reply: string;
  operations: BimOp[];
  rejected: RejectedOp[];
  provider: AiProviderId;
  model: string;
}

export interface AiEnvInfo {
  defaultProvider?: AiProviderId;
  defaultModel?: string;
  defaultBaseUrl?: string;
  envKeys: Record<AiProviderId, boolean>;
}
