"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Send,
  Settings,
  Sparkles,
  Trash2,
  TriangleAlert,
  Wand2,
  X,
} from "lucide-react";
import { applyOps, type ApplyOpsResult, type BimOp, type RejectedOp } from "@/lib/bim/ops";
import { describeModel } from "@/lib/bim/describe";
import type { BimModel } from "@/lib/bim/types";
import {
  isAiProviderId,
  type AiChatResponse,
  type AiConfig,
  type AiEnvInfo,
  type AiProviderId,
  type ChatMessage,
} from "@/lib/ai/types";

export interface AiApplyMeta {
  focusLevelId?: string | null;
  selectId?: string | null;
}

interface Props {
  projectId: number;
  projectName: string;
  model: BimModel;
  activeLevelId: string;
  selectedId: string | null;
  onApplyModel: (next: BimModel, meta: AiApplyMeta) => void;
}

interface ProviderPreset {
  id: string;
  label: string;
  provider: AiProviderId;
  baseUrl: string;
  keyOptional?: boolean;
  keyHint: string;
  models: string[];
}

const PRESETS: ProviderPreset[] = [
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

interface StoredSettings {
  preset: string;
  provider: AiProviderId;
  model: string;
  baseUrl: string;
  apiKey: string;
  autoApply: boolean;
}

const DEFAULT_SETTINGS: StoredSettings = {
  preset: "openai",
  provider: "openai",
  model: "gpt-4o-mini",
  baseUrl: "https://api.openai.com/v1",
  apiKey: "",
  autoApply: false,
};

const SUGGESTIONS = [
  "Add a 4 × 3 m room in the corner with a door",
  "Make all walls on the active level 2.8 m high",
  "Add a 1.8 m window in the middle of the longest wall",
  "Add a column at each corner of the building",
  "Delete the last window",
];

const SETTINGS_KEY = "bim.ai.settings.v1";
const CHAT_KEY = (projectId: number) => `bim.ai.chat.${projectId}`;

function loadSettings(): StoredSettings | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(SETTINGS_KEY);
    if (!raw) return null;
    const data: unknown = JSON.parse(raw);
    if (typeof data !== "object" || data === null) return null;
    const d = data as Record<string, unknown>;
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
function hasUserSettings(s: StoredSettings | null): boolean {
  if (!s) return false;
  return (
    s.apiKey.trim() !== "" ||
    s.model !== DEFAULT_SETTINGS.model ||
    s.baseUrl !== DEFAULT_SETTINGS.baseUrl ||
    s.preset !== DEFAULT_SETTINGS.preset ||
    s.autoApply !== DEFAULT_SETTINGS.autoApply
  );
}

function loadChat(projectId: number): ChatMessage[] {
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

export default function AiPanel({
  projectId,
  projectName,
  model,
  activeLevelId,
  selectedId,
  onApplyModel,
}: Props) {
  const [settings, setSettings] = useState<StoredSettings>(() => loadSettings() ?? DEFAULT_SETTINGS);
  const [hadStored] = useState(() => hasUserSettings(loadSettings()));
  const [messages, setMessages] = useState<ChatMessage[]>(() => loadChat(projectId));
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<{ ops: BimOp[]; rejected: RejectedOp[] } | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [env, setEnv] = useState<AiEnvInfo | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const modelRef = useRef(model);

  useEffect(() => {
    modelRef.current = model;
  }, [model]);

  // Settings (including the API key) live only in this browser.
  useEffect(() => {
    try {
      window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch {
      // storage unavailable (private mode) – settings still work for this session
    }
  }, [settings]);

  useEffect(() => {
    try {
      window.localStorage.setItem(CHAT_KEY(projectId), JSON.stringify(messages.slice(-40)));
    } catch {
      // ignore
    }
  }, [projectId, messages]);

  // Adopt server-side .env defaults for users who have not configured a provider yet.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/ai/config");
        if (!res.ok) return;
        const info = (await res.json()) as AiEnvInfo;
        if (cancelled) return;
        setEnv(info);
        if (!hadStored && info.defaultProvider) {
          const dp = info.defaultProvider;
          setSettings((s) => {
            const match =
              PRESETS.find(
                (p) => p.provider === dp && info.defaultBaseUrl && p.baseUrl === info.defaultBaseUrl,
              ) ?? PRESETS.find((p) => p.provider === dp);
            return {
              ...s,
              preset: match?.id ?? s.preset,
              provider: dp,
              model: info.defaultModel ?? match?.models[0] ?? s.model,
              baseUrl: info.defaultBaseUrl ?? match?.baseUrl ?? s.baseUrl,
            };
          });
        }
      } catch {
        // no server env info – local settings still work
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hadStored]);

  const preset = PRESETS.find((p) => p.id === settings.preset) ?? PRESETS[0];

  // Dry-run against the live model: updates automatically if the model changes while the card is open.
  const preview: ApplyOpsResult | null = useMemo(() => {
    if (!pending) return null;
    return applyOps(model, pending.ops, { activeLevelId });
  }, [pending, model, activeLevelId]);

  const updateSettings = (patch: Partial<StoredSettings>) =>
    setSettings((s) => ({ ...s, ...patch }));

  const onPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0];
    setSettings((s) => ({
      ...s,
      preset: p.id,
      provider: p.provider,
      model: p.models[0] ?? s.model,
      baseUrl: p.baseUrl,
      apiKey: s.provider === p.provider ? s.apiKey : "",
    }));
  };

  const appendToLastAssistant = (suffix: string) => {
    setMessages((prev) => {
      const copy = [...prev];
      for (let i = copy.length - 1; i >= 0; i--) {
        if (copy[i].role === "assistant") {
          copy[i] = { ...copy[i], content: `${copy[i].content}\n\n${suffix}` };
          break;
        }
      }
      return copy;
    });
  };

  const applyAndNotify = (res: ApplyOpsResult, viaAuto: boolean) => {
    if (res.applied.length > 0) {
      onApplyModel(res.model, { focusLevelId: res.focusLevelId, selectId: res.selectId });
    }
    const lines: string[] = [];
    if (res.applied.length > 0) {
      lines.push(
        `✓ ${viaAuto ? "Applied automatically" : "Applied"}: ${res.applied.length} change${res.applied.length === 1 ? "" : "s"}${res.skipped.length ? `, ${res.skipped.length} skipped` : ""}. Undo with Ctrl+Z if needed.`,
      );
    } else {
      lines.push(
        `✓ No changes applied${res.skipped.length ? ` — ${res.skipped.length} operation${res.skipped.length === 1 ? "" : "s"} skipped` : ""}.`,
      );
    }
    for (const s of res.skipped) lines.push(`• Skipped #${s.index + 1} (${s.op}): ${s.reason}`);
    appendToLastAssistant(lines.join("\n"));
  };

  const applyPending = () => {
    if (!pending) return;
    const res = applyOps(modelRef.current, pending.ops, { activeLevelId });
    applyAndNotify(res, false);
    setPending(null);
    setError(null);
  };

  const discardPending = () => {
    if (!pending) return;
    setPending(null);
    setError(null);
    appendToLastAssistant("✕ Proposed changes discarded — the model was not modified.");
  };

  const clearChat = () => {
    setMessages([]);
    setPending(null);
    setError(null);
  };

  const send = async () => {
    const text = input.trim();
    if (!text || busy || pending) return;
    const config: AiConfig = {
      provider: settings.provider,
      model: settings.model.trim(),
      baseUrl: settings.baseUrl.trim() || undefined,
      apiKey: settings.apiKey.trim() || undefined,
    };
    if (!config.model) {
      setError("Choose a model in the assistant settings first.");
      setShowSettings(true);
      return;
    }
    if (!config.apiKey && config.provider !== "openai-compatible" && !env?.envKeys[config.provider]) {
      setError("Enter an API key in the assistant settings (or configure one in .env.local).");
      setShowSettings(true);
      return;
    }
    setError(null);
    const userMsg: ChatMessage = { role: "user", content: text };
    const history = [...messages, userMsg].slice(-20);
    setMessages(history);
    setInput("");
    setBusy(true);
    try {
      const context = describeModel(modelRef.current, { projectName, activeLevelId, selectedId });
      const res = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config, messages: history, context }),
      });
      const raw: unknown = await res.json().catch(() => null);
      const data = (raw && typeof raw === "object" ? raw : {}) as Partial<AiChatResponse> & {
        error?: unknown;
      };
      if (!res.ok) {
        throw new Error(typeof data.error === "string" ? data.error : `Request failed (${res.status}).`);
      }
      const reply =
        typeof data.reply === "string" && data.reply.trim() ? data.reply.trim() : "(no reply)";
      const ops = Array.isArray(data.operations) ? data.operations : [];
      const rejected = Array.isArray(data.rejected) ? data.rejected : [];
      setMessages([...history, { role: "assistant", content: reply }]);
      if (ops.length === 0) {
        if (rejected.length > 0) {
          const lines = rejected.map((r) => `• #${r.index + 1} (${r.op}): ${r.reason}`);
          appendToLastAssistant(
            `⚠ ${rejected.length} proposed operation${rejected.length === 1 ? " was" : "s were"} rejected:\n${lines.join("\n")}`,
          );
        }
        return;
      }
      const destructive = ops.some((op) => op.op === "delete_elements" || op.op === "delete_level");
      if (settings.autoApply && !destructive) {
        const appliedRes = applyOps(modelRef.current, ops, { activeLevelId });
        applyAndNotify(appliedRes, true);
      } else {
        setPending({ ops, rejected });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong while contacting the provider.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            AI assistant
          </p>
          <h2 className="truncate text-sm font-semibold text-slate-900">
            {preset.label} · {settings.model || "no model"}
          </h2>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {messages.length > 0 && (
            <button
              type="button"
              title="Clear conversation"
              onClick={clearChat}
              className="rounded-md p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
            >
              <Trash2 size={15} />
            </button>
          )}
          <button
            type="button"
            title={showSettings ? "Hide assistant settings" : "Assistant settings"}
            onClick={() => setShowSettings((v) => !v)}
            className={`rounded-md p-1.5 transition ${
              showSettings
                ? "bg-blue-50 text-blue-600"
                : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            }`}
          >
            <Settings size={15} />
          </button>
        </div>
      </div>

      {showSettings && (
        <div className="space-y-2.5 border-b border-slate-200 bg-slate-50/80 px-4 py-3">
          <label className="block text-xs text-slate-500">
            <span className="mb-1 block">Provider</span>
            <select
              value={settings.preset}
              onChange={(e) => onPreset(e.target.value)}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            >
              {PRESETS.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-xs text-slate-500">
            <span className="mb-1 block">Model</span>
            <input
              list="ai-model-suggestions"
              value={settings.model}
              onChange={(e) => updateSettings({ model: e.target.value })}
              placeholder="e.g. gpt-4o-mini"
              spellCheck={false}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            />
            <datalist id="ai-model-suggestions">
              {preset.models.map((m) => (
                <option key={m} value={m} />
              ))}
            </datalist>
          </label>
          <label className="block text-xs text-slate-500">
            <span className="mb-1 block">Base URL</span>
            <input
              value={settings.baseUrl}
              onChange={(e) => updateSettings({ baseUrl: e.target.value })}
              placeholder="https://…"
              spellCheck={false}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[13px] text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            />
          </label>
          <label className="block text-xs text-slate-500">
            <span className="mb-1 block">
              API key{" "}
              {preset.keyOptional && (
                <span className="text-slate-400">(optional for this provider)</span>
              )}
            </span>
            <div className="relative">
              <input
                type={showKey ? "text" : "password"}
                value={settings.apiKey}
                onChange={(e) => updateSettings({ apiKey: e.target.value })}
                placeholder={preset.keyHint}
                autoComplete="off"
                spellCheck={false}
                className="w-full rounded-md border border-slate-200 bg-white py-1.5 pl-2 pr-8 text-[13px] text-slate-800 outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
              <button
                type="button"
                title={showKey ? "Hide key" : "Show key"}
                onClick={() => setShowKey((v) => !v)}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-400 transition hover:text-slate-700"
              >
                {showKey ? <EyeOff size={14} /> : <Eye size={14} />}
              </button>
            </div>
          </label>
          <div className="flex items-start gap-1.5 text-[11px] leading-relaxed text-slate-400">
            <KeyRound size={12} className="mt-0.5 shrink-0" />
            <span>
              Stored only in this browser and sent with each request; nothing is saved on the server.
            </span>
          </div>
          {env?.envKeys[settings.provider] && !settings.apiKey && (
            <p className="rounded-md bg-emerald-50 px-2 py-1.5 text-[11px] leading-relaxed text-emerald-700">
              A server key from .env.local is configured and will be used while the field above is
              empty.
            </p>
          )}
          <label className="flex cursor-pointer items-start gap-2 text-xs text-slate-600">
            <input
              type="checkbox"
              checked={settings.autoApply}
              onChange={(e) => updateSettings({ autoApply: e.target.checked })}
              className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 accent-blue-600"
            />
            <span>
              Apply automatically — skip the Apply/Discard step for additions and edits. Deletions
              always show the preview first.
            </span>
          </label>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3">
        <div className="flex flex-col gap-3">
          {messages.length === 0 && (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-200 px-3 py-6 text-center">
              <span className="grid h-10 w-10 place-items-center rounded-full bg-blue-50 text-blue-600">
                <Sparkles size={18} />
              </span>
              <p className="text-sm font-medium text-slate-700">Describe the change you want</p>
              <p className="max-w-[280px] text-xs leading-relaxed text-slate-500">
                The assistant edits the real model ({projectName}) through validated operations.
                Nothing changes until you press Apply, unless you turn on auto-apply in settings.
              </p>
              <div className="mt-1 flex flex-wrap justify-center gap-1.5">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => {
                      setInput(s);
                      inputRef.current?.focus();
                    }}
                    className="rounded-full border border-slate-200 bg-white px-2.5 py-1 text-[11px] text-slate-600 transition hover:border-blue-300 hover:text-blue-700"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((m, i) => (
            <div
              key={i}
              className={`flex gap-2 ${m.role === "user" ? "justify-end" : "justify-start"}`}
            >
              {m.role === "assistant" && (
                <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600">
                  <Bot size={14} />
                </span>
              )}
              <div
                className={`max-w-[85%] whitespace-pre-wrap break-words rounded-xl px-3 py-2 text-[13px] leading-relaxed ${
                  m.role === "user"
                    ? "bg-blue-600 text-white"
                    : "bg-slate-100 text-slate-700"
                }`}
              >
                {m.content}
              </div>
            </div>
          ))}

          {busy && (
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-600">
                <Bot size={14} />
              </span>
              <Loader2 size={13} className="animate-spin" /> Thinking…
            </div>
          )}

          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
              <TriangleAlert size={14} className="mt-0.5 shrink-0" />
              <span className="min-w-0 break-words">{error}</span>
              <button
                type="button"
                title="Dismiss"
                onClick={() => setError(null)}
                className="ml-auto shrink-0 rounded p-0.5 text-red-400 transition hover:bg-red-100 hover:text-red-700"
              >
                <X size={13} />
              </button>
            </div>
          )}

          {pending && preview && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/60 p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-xs font-semibold text-blue-900">
                  <Wand2 size={14} /> Proposed changes ({pending.ops.length})
                </p>
                <span className="text-[11px] text-blue-700">
                  {preview.applied.length} will apply
                  {preview.skipped.length ? `, ${preview.skipped.length} skipped` : ""}
                </span>
              </div>
              <ul className="mt-2 space-y-1 text-xs">
                {preview.applied.map((a) => (
                  <li key={a.index} className="flex gap-1.5 text-slate-700">
                    <span
                      className={`mt-1 h-1.5 w-1.5 shrink-0 rounded-full ${
                        a.kind === "add"
                          ? "bg-emerald-500"
                          : a.kind === "update"
                            ? "bg-blue-500"
                            : "bg-red-500"
                      }`}
                    />
                    <span className="min-w-0 break-words">{a.summary}</span>
                  </li>
                ))}
                {preview.skipped.map((s) => (
                  <li key={`s-${s.index}`} className="flex gap-1.5 text-amber-800">
                    <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      #{s.index + 1} {s.op}: {s.reason}
                    </span>
                  </li>
                ))}
                {pending.rejected.map((r) => (
                  <li key={`r-${r.index}`} className="flex gap-1.5 text-amber-800">
                    <TriangleAlert size={12} className="mt-0.5 shrink-0" />
                    <span className="min-w-0 break-words">
                      Rejected #{r.index + 1} {r.op}: {r.reason}
                    </span>
                  </li>
                ))}
              </ul>
              {pending.ops.some((op) => op.op === "delete_elements" || op.op === "delete_level") && (
                <p className="mt-2 rounded-md bg-red-50 px-2 py-1.5 text-[11px] text-red-700">
                  This change set contains deletions — they run only when you press Apply.
                </p>
              )}
              <div className="mt-2.5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={applyPending}
                  disabled={preview.applied.length === 0}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Check size={13} />
                  Apply{" "}
                  {preview.applied.length > 0
                    ? `${preview.applied.length} change${preview.applied.length === 1 ? "" : "s"}`
                    : "changes"}
                </button>
                <button
                  type="button"
                  onClick={discardPending}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:bg-slate-50"
                >
                  Discard
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="border-t border-slate-200 p-3">
        <div className="rounded-lg border border-slate-200 bg-white focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20">
          <textarea
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.stopPropagation();
                if (!e.shiftKey) {
                  e.preventDefault();
                  if (!busy && !pending) void send();
                }
              }
            }}
            rows={2}
            disabled={busy}
            placeholder={
              pending
                ? "Apply or discard the proposed changes first…"
                : "Ask for a change, e.g. “add a 4 × 3 m room with a door”"
            }
            className="block w-full resize-none bg-transparent px-3 py-2 text-[13px] leading-relaxed text-slate-800 outline-none placeholder:text-slate-400 disabled:opacity-60"
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <span className="pl-1 text-[11px] text-slate-400">
              Enter to send · Shift+Enter for a new line
            </span>
            <button
              type="button"
              onClick={() => void send()}
              disabled={busy || pending !== null || !input.trim()}
              title="Send"
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {busy ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />}
              {busy ? "Thinking" : "Send"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
