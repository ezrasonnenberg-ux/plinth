import { sanitizeOps } from "@/lib/bim/ops";
import { extractJsonPlan } from "@/lib/ai/parse";
import { buildSystemPrompt } from "@/lib/ai/prompt";
import { ProviderError, callProvider } from "@/lib/ai/providers";
import { ENV_KEYS, env } from "@/lib/ai/env";
import {
  AI_PROVIDERS,
  isAiProviderId,
  type AiChatResponse,
  type AiConfig,
  type ChatMessage,
} from "@/lib/ai/types";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_HISTORY = 20;
const MAX_MESSAGE_CHARS = 8000;
const MAX_TOTAL_MESSAGE_CHARS = 24000;
const MAX_CONTEXT_CHARS = 60000;

function readConfig(raw: unknown): { config: AiConfig } | { error: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { error: "Missing config." };
  }
  const c = raw as Record<string, unknown>;
  if (!isAiProviderId(c.provider)) {
    return { error: `Unsupported provider. Use one of: ${AI_PROVIDERS.join(", ")}.` };
  }
  const provider = c.provider;
  const modelIn = typeof c.model === "string" ? c.model.trim() : "";
  const model = (modelIn || env("LLM_MODEL")).slice(0, 120);
  if (!model) return { error: "Missing model name." };

  const baseUrlIn = typeof c.baseUrl === "string" ? c.baseUrl.trim().slice(0, 500) : "";
  const baseUrl = baseUrlIn || env("LLM_BASE_URL").slice(0, 500);
  const providedKey = typeof c.apiKey === "string" ? c.apiKey.trim().slice(0, 500) : "";
  const envKey = ENV_KEYS[provider].map(env).find((v) => v !== "") ?? "";
  const apiKey = providedKey || envKey;
  if (!apiKey && provider !== "openai-compatible") {
    return {
      error:
        "No API key provided. Enter one in the assistant settings or set it in .env.local (LLM_API_KEY, OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY).",
    };
  }
  const config: AiConfig = { provider, model, baseUrl: baseUrl || undefined, apiKey: apiKey || undefined };
  return { config };
}

function readMessages(raw: unknown): ChatMessage[] | string {
  if (!Array.isArray(raw)) return "Missing messages.";
  const out: ChatMessage[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const m = item as Record<string, unknown>;
    const role = m.role === "assistant" ? "assistant" : m.role === "user" ? "user" : null;
    const content = typeof m.content === "string" ? m.content.trim() : "";
    if (!role || !content) continue;
    out.push({ role, content: content.slice(0, MAX_MESSAGE_CHARS) });
  }
  if (out.length === 0) return "No valid messages.";
  const recent = out.slice(-MAX_HISTORY);
  if (recent[recent.length - 1].role !== "user") return "The last message must be from the user.";

  const trimmed: ChatMessage[] = [];
  let total = 0;
  for (let i = recent.length - 1; i >= 0; i--) {
    const m = recent[i];
    if (trimmed.length > 0 && total + m.content.length > MAX_TOTAL_MESSAGE_CHARS) break;
    trimmed.unshift(m);
    total += m.content.length;
  }
  return trimmed;
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return Response.json({ error: "Invalid request body." }, { status: 400 });
    }
    body = parsed as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const cfg = readConfig(body.config);
  if ("error" in cfg) return Response.json({ error: cfg.error }, { status: 400 });

  const messages = readMessages(body.messages);
  if (typeof messages === "string") return Response.json({ error: messages }, { status: 400 });

  const context = typeof body.context === "string" ? body.context.trim().slice(0, MAX_CONTEXT_CHARS) : "";
  if (!context) return Response.json({ error: "Missing model snapshot." }, { status: 400 });

  try {
    const raw = await callProvider(cfg.config, buildSystemPrompt(context), messages);
    const plan = extractJsonPlan(raw);
    const { ops, rejected } = sanitizeOps(plan.operations);
    const payload: AiChatResponse = {
      reply: plan.reply,
      operations: ops,
      rejected,
      provider: cfg.config.provider,
      model: cfg.config.model,
    };
    return Response.json(payload);
  } catch (e) {
    if (e instanceof ProviderError) {
      return Response.json({ error: e.message }, { status: e.status });
    }
    const message =
      e instanceof Error ? e.message : "Unexpected error while talking to the provider.";
    return Response.json({ error: message }, { status: 502 });
  }
}
