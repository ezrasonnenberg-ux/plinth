/**
 * Extract the { reply, operations } plan from whatever text the model returned.
 * Models occasionally wrap JSON in code fences or add a sentence before/after it.
 */

export interface ParsedPlan {
  reply: string;
  operations: unknown[];
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

export function extractJsonPlan(text: string): ParsedPlan {
  const raw = text.trim();
  if (!raw) throw new Error("The model returned an empty response.");

  let body = raw;
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  if (fence && fence[1].trim()) body = fence[1].trim();

  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start === -1 || end === -1 || end < start) {
    throw new Error("The model did not return a JSON object.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body.slice(start, end + 1));
  } catch {
    throw new Error("The model returned invalid JSON. Try again or pick a stronger model.");
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) throw new Error("The model returned an empty operation list.");
    return { reply: "", operations: parsed };
  }
  if (!isRecord(parsed)) {
    throw new Error("The model returned unexpected JSON (expected an object with reply and operations).");
  }

  // Tolerate a bare operation object as the whole response.
  if (typeof parsed.op === "string") {
    const reply = typeof parsed.reply === "string" ? parsed.reply.trim() : "";
    const { reply: _reply, ...op } = parsed;
    void _reply;
    return { reply, operations: [op] };
  }

  const reply =
    typeof parsed.reply === "string"
      ? parsed.reply.trim()
      : typeof parsed.message === "string"
        ? parsed.message.trim()
        : "";
  const operations = Array.isArray(parsed.operations)
    ? parsed.operations
    : Array.isArray(parsed.ops)
      ? parsed.ops
      : [];

  if (!reply && operations.length === 0) {
    throw new Error("The model did not return a reply or any operations.");
  }
  return { reply, operations };
}
