import { isAiProviderId, type AiProviderId, type ChatMessage } from "./types";

/**
 * Browser-side AI panel settings and chat history.
 *
 * Everything here is localStorage-backed and only ever runs in the browser
 * (the loaders are SSR-safe and return empty values on the server).
 */

/** A curated provider/model preset shown in the AI settings UI. */
export interface ProviderPreset {
  id: string;
  label: string;
  provider: AiProviderId;
  baseUrl: string;
  keyOptional?: boolean;
  keyHint: string;
  models: string[];
}

export const PRESETS: ProviderPreset[] = [
  {
    id: "openai",
    label: "OpenAI",
    provider: "openai",
    baseUrl: "https://api.openai.com/v1",
    keyHint: "sk-…",
    models: ["gpt-4o-mini", "gpt-4.1-mini", "gpt-4o", "gpt-4.1"],
  },
  {
    id: "anthropic",
    label: "Anthropic (Claude)",
    provider: "anthropic",
    baseUrl: "https://api.anthropic.com",
    keyHint: "sk-ant-…",
    models: ["claude-sonnet-4-5", "claude-haiku-4-5", "claude-opus-4-1"],
  },
  {
    id: "google",
    label: "Google Gemini",
    provider: "google",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    keyHint: "AIza…",
    models: ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    provider: "openai-compatible",
    baseUrl: "https://openrouter.ai/api/v1",
    keyHint: "sk-or-…",
    models: [
      "openai/gpt-4o-mini",
      "anthropic/claude-sonnet-4.5",
      "google/gemini-2.5-flash",
      "meta-llama/llama-3.3-70b-instruct",
    ],
  },
  {
    id: "groq",
    label: "Groq",
    provider: "openai-compatible",
    baseUrl: "https://api.groq.com/openai/v1",
    keyHint: "gsk_…",
    models: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant"],
  },
  {
    id: "ollama",
    label: "Ollama (local)",
    provider: "openai-compatible",
    baseUrl: "http://localhost:11434/v1",
    keyOptional: true,
    keyHint: "not needed for local servers",
    models: ["qwen2.5-coder:7b", "qwen3:8b", "llama3.2", "mistral"],
  },
  {
    id: "lmstudio",
    label: "LM Studio (local)",
    provider: "openai-compatible",
    baseUrl: "http://localhost:1234/v1",
    keyOptional: true,
    keyHint: "not needed for local servers",
    models: ["local-model"],
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    provider: "openai-compatible",
    baseUrl: "",
    keyOptional: true,
    keyHint: "optional",
    models: [],
  },
];

export interface StoredSettings {
  preset: string;
  provider: AiProviderId;
  model: string;
  baseUrl: string;
  apiKey: string;
  autoApply: boolean;
}

export const DEFAULT_SETTINGS: StoredSettings = {
  preset: "openai",
  provider: "openai",
  model: "gpt-4o-mini",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  autoApply: false,
};

export const SUGGESTIONS = [
  "Add a 4 × 3 m room in the corner with a door",
  "Add a 2 × 2 m bathroom named Bathroom",
  "Make all walls on the active level 2.8 m high",
  "Add a 1.8 m window in the middle of the longest wall",
  "Add a column at each corner of the building",
  "Delete the last window",
];

const SETTINGS_KEY = "bim.ai.settings.v1";
const CHAT_KEY = (projectId: number) => `bim.ai.chat.${projectId}`;

/** Read stored AI settings, validating every field and repairing stale presets. */
export function loadSettings(): StoredSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const d = data as Record<string, unknown>;
    // A stored provider wins; otherwise derive it from the stored preset.
    const provider: AiProviderId = isAiProviderId(d.provider)
      ? d.provider
      : (PRESETS.find((p) => p.id === d.preset)?.provider ?? "openai");
    const preset =
      typeof d.preset === "string" && PRESETS.some((p) => p.id === d.preset)
        ? d.preset
        : (PRESETS.find((p) => p.provider === provider)?.id ?? "openai");
    return {
      preset,
      provider,
      model: typeof d.model === "string" ? d.model : "",
      baseUrl: typeof d.baseUrl === "string" ? d.baseUrl : "",
      apiKey: typeof d.apiKey === "string" ? d.apiKey : "",
      autoApply: d.autoApply === true,
    };
  } catch {
    return null;
  }
}

/** True once the user has actually configured something (not just our defaults). */
export function hasUserSettings(s: StoredSettings | null): boolean {
  if (!s) return false;
  return (
    s.apiKey.trim() !== "" ||
    s.model !== DEFAULT_SETTINGS.model ||
    s.baseUrl !== DEFAULT_SETTINGS.baseUrl ||
    s.preset !== DEFAULT_SETTINGS.preset ||
    s.autoApply !== DEFAULT_SETTINGS.autoApply
  );
}

/** Read the last 40 chat messages for a project. */
export function loadChat(projectId: number): ChatMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(CHAT_KEY(projectId));
    if (!raw) return [];
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return [];
    const out: ChatMessage[] = [];
    for (const item of data) {
      if (typeof item !== "object" || item === null) continue;
      const m = item as Record<string, unknown>;
      if ((m.role === "user" || m.role === "assistant") && typeof m.content === "string") {
        out.push({ role: m.role, content: m.content });
      }
    }
    return out.slice(-40);
  } catch {
    return [];
  }
}

/** Persist AI settings; silently no-ops when storage is unavailable. */
export function saveSettings(settings: StoredSettings): void {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // storage unavailable (private mode) – settings still work for this session
  }
}

/** Persist the most recent chat messages for a project. */
export function saveChat(projectId: number, messages: ChatMessage[]): void {
  try {
    window.localStorage.setItem(CHAT_KEY(projectId), JSON.stringify(messages.slice(-40)));
  } catch {
    // ignore
  }
}
