import type { AiConfig, AiProviderId, ChatMessage } from "./types";

/**
 * Server-side provider adapters. Plain fetch only (no SDKs): OpenAI-compatible
 * (OpenAI, OpenRouter, Groq, Ollama, LM Studio, vLLM, ...), Anthropic and Google
 * Gemini. No streaming in v1 – every provider returns one JSON plan.
 */

export class ProviderError extends Error {
  status: number;
  constructor(message: string, status = 502) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
  }
}

const TIMEOUT_MS = 60_000;
const OPENAI_DEFAULT = "https://api.openai.com/v1";
const ANTHROPIC_DEFAULT = "https://api.anthropic.com";
const GOOGLE_DEFAULT = "https://generativelanguage.googleapis.com/v1beta";

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function normalizeBaseUrl(raw: string | undefined, provider: AiProviderId): string {
  let value = (raw ?? "").trim();
  if (!value) {
    if (provider === "openai") value = OPENAI_DEFAULT;
    else if (provider === "anthropic") value = ANTHROPIC_DEFAULT;
    else if (provider === "google") value = GOOGLE_DEFAULT;
  }
  if (!value) throw new ProviderError("This provider needs a base URL.", 400);

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new ProviderError(`Invalid base URL "${value}".`, 400);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ProviderError("Base URL must start with http:// or https://.", 400);
  }
  if (url.username || url.password) {
    throw new ProviderError("Base URL must not contain credentials.", 400);
  }
  url.hash = "";
  const path = url.pathname.replace(/\/+$/, "");
  let out = url.toString().replace(/\/+$/, "");
  // Bare host for a local OpenAI-compatible server -> assume the /v1 root.
  if (provider === "openai-compatible" && path === "") out = `${out}/v1`;
  return out;
}

interface JsonResponse {
  ok: boolean;
  status: number;
  data: unknown;
}

async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  signal: AbortSignal,
): Promise<JsonResponse> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
      signal,
    });
  } catch (e) {
    if (signal.aborted) {
      throw new ProviderError("The provider took too long to respond (60 s timeout).", 504);
    }
    const msg = e instanceof Error ? e.message : String(e);
    throw new ProviderError(`Could not reach the provider: ${msg}`, 502);
  }
  const text = await res.text();
  let data: unknown = text;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      // keep raw text for the error message
    }
  } else {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

function errorMessage(data: unknown, status: number): string {
  if (isRecord(data)) {
    const err = data.error;
    if (isRecord(err) && typeof err.message === "string") return err.message;
    if (typeof err === "string") return err;
    if (typeof data.message === "string") return data.message;
  }
  if (typeof data === "string" && data.trim()) return data.trim().slice(0, 300);
  return `Provider returned HTTP ${status}`;
}

interface Turn {
  role: "user" | "assistant";
  content: string;
}

/** Anthropic / Gemini require alternating turns that start with the user. */
function normalizeTurns(messages: ChatMessage[]): Turn[] {
  const merged: Turn[] = [];
  for (const m of messages) {
    const content = m.content.trim();
    if (!content) continue;
    const last = merged[merged.length - 1];
    if (last && last.role === m.role) last.content += `\n\n${content}`;
    else merged.push({ role: m.role, content });
  }
  if (merged.length === 0) merged.push({ role: "user", content: "(no message)" });
  if (merged[0].role !== "user") merged.unshift({ role: "user", content: "(continue)" });
  return merged;
}

function pickOpenAiContent(data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) return "";
  const first = data.choices[0];
  if (!isRecord(first)) return "";
  const msg = first.message;
  if (isRecord(msg)) {
    if (typeof msg.content === "string") return msg.content;
    if (Array.isArray(msg.content)) {
      return msg.content
        .map((p) => (isRecord(p) && typeof p.text === "string" ? p.text : ""))
        .join("");
    }
  }
  if (typeof first.text === "string") return first.text;
  return "";
}

interface CallArgs {
  config: AiConfig;
  base: string;
  key: string;
  system: string;
  messages: ChatMessage[];
  signal: AbortSignal;
}

async function callOpenAiCompatible(args: CallArgs): Promise<string> {
  const { config, base, key, system, messages, signal } = args;
  const url = base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
  const body: Record<string, unknown> = {
    model: config.model,
    temperature: 0.1,
    messages: [
      { role: "system", content: system },
      ...messages.map((m) => ({ role: m.role, content: m.content })),
    ],
    response_format: { type: "json_object" },
  };
  const headers: Record<string, string> = {};
  if (key) headers.Authorization = `Bearer ${key}`;

  let result = await postJson(url, headers, body, signal);
  if (
    !result.ok &&
    result.status === 400 &&
    /response_format|temperature/i.test(errorMessage(result.data, result.status))
  ) {
    // Some OpenAI-compatible servers reject response_format / temperature.
    const retry: Record<string, unknown> = { ...body };
    delete retry.response_format;
    delete retry.temperature;
    result = await postJson(url, headers, retry, signal);
  }
  if (!result.ok) {
    throw new ProviderError(
      `Provider error (${result.status}): ${errorMessage(result.data, result.status)}`,
      502,
    );
  }
  const content = pickOpenAiContent(result.data);
  if (!content.trim()) throw new ProviderError("The provider returned an empty response.", 502);
  return content;
}

function pickAnthropicContent(data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.content)) return "";
  return data.content
    .map((b) => (isRecord(b) && b.type === "text" && typeof b.text === "string" ? b.text : ""))
    .join("");
}

async function callAnthropic(args: CallArgs): Promise<string> {
  const { config, base, key, system, messages, signal } = args;
  const url = base.endsWith("/messages")
    ? base
    : base.endsWith("/v1")
      ? `${base}/messages`
      : `${base}/v1/messages`;
  const result = await postJson(
    url,
    { "x-api-key": key, "anthropic-version": "2023-06-01" },
    { model: config.model, max_tokens: 4096, temperature: 0.1, system, messages: normalizeTurns(messages) },
    signal,
  );
  if (!result.ok) {
    throw new ProviderError(
      `Provider error (${result.status}): ${errorMessage(result.data, result.status)}`,
      502,
    );
  }
  const content = pickAnthropicContent(result.data);
  if (!content.trim()) throw new ProviderError("The provider returned an empty response.", 502);
  return content;
}

function pickGoogleContent(data: unknown): string {
  if (!isRecord(data) || !Array.isArray(data.candidates) || data.candidates.length === 0) return "";
  const c = data.candidates[0];
  if (!isRecord(c) || !isRecord(c.content) || !Array.isArray(c.content.parts)) return "";
  return c.content.parts
    .map((p) => (isRecord(p) && typeof p.text === "string" ? p.text : ""))
    .join("");
}

async function callGoogle(args: CallArgs): Promise<string> {
  const { config, base, key, system, messages, signal } = args;
  const endpoint = base.includes(":generateContent")
    ? base
    : `${base}/models/${encodeURIComponent(config.model)}:generateContent`;
  const url = new URL(endpoint);
  url.searchParams.set("key", key);
  const contents = normalizeTurns(messages).map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content }],
  }));
  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: system }] },
    contents,
    generationConfig: { temperature: 0.1, responseMimeType: "application/json" },
  };
  let result = await postJson(url.toString(), {}, body, signal);
  if (
    !result.ok &&
    result.status === 400 &&
    /responseMimeType|response_mime_type/i.test(errorMessage(result.data, result.status))
  ) {
    const retry: Record<string, unknown> = { ...body, generationConfig: { temperature: 0.1 } };
    result = await postJson(url.toString(), {}, retry, signal);
  }
  if (!result.ok) {
    throw new ProviderError(
      `Provider error (${result.status}): ${errorMessage(result.data, result.status)}`,
      502,
    );
  }
  const content = pickGoogleContent(result.data);
  if (!content.trim()) {
    const reason =
      isRecord(result.data) &&
      isRecord(result.data.promptFeedback) &&
      typeof result.data.promptFeedback.blockReason === "string"
        ? result.data.promptFeedback.blockReason
        : "";
    throw new ProviderError(
      reason ? `Gemini blocked the request (${reason}).` : "The provider returned an empty response.",
      502,
    );
  }
  return content;
}

/** Sends the conversation to the configured provider and returns its raw text. */
export async function callProvider(
  config: AiConfig,
  system: string,
  messages: ChatMessage[],
): Promise<string> {
  const key = (config.apiKey ?? "").trim();
  if (config.provider !== "openai-compatible" && !key) {
    throw new ProviderError(
      "No API key provided. Enter one in the assistant settings or configure it in .env.local.",
      400,
    );
  }
  const base = normalizeBaseUrl(config.baseUrl, config.provider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  const args: CallArgs = { config, base, key, system, messages, signal: controller.signal };
  try {
    if (config.provider === "anthropic") return await callAnthropic(args);
    if (config.provider === "google") return await callGoogle(args);
    return await callOpenAiCompatible(args);
  } finally {
    clearTimeout(timer);
  }
}
