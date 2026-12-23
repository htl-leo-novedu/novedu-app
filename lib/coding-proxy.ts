import type { ReasoningLevel } from "@/lib/llm/provider";

// Pure helpers for the OpenAI-compatible coding proxy. No I/O, so they unit-test
// hermetically. The route handler (app/api/coding/v1/chat/completions) wires these
// to checkCode + loadCoding + the SCCH fetch.

/** OpenAI-style error envelope, e.g. `{ error: { message, type, code, param } }`. */
export interface OpenAiErrorBody {
  error: { message: string; type: string; code: string | null; param: string | null };
}

export function openaiError(
  message: string,
  type = "invalid_request_error",
  code: string | null = null,
): OpenAiErrorBody {
  return { error: { message, type, code, param: null } };
}

/**
 * Extracts the API key from an Authorization header value. Accepts
 * "Bearer <token>" (case-insensitive scheme) and returns the token VERBATIM —
 * nothing is stripped, so the key's own `nvk-` prefix (and any other leading
 * sequence a client may send, e.g. "sk-") survives intact and is matched as
 * stored. Returns null when absent or empty. Whether the token is a real key is
 * left to `lookupCodingKey`.
 */
export function parseBearerKey(headerValue: string | null): string | null {
  if (!headerValue) return null;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  if (!match) return null;
  const token = (match[1] ?? "").trim();
  return token === "" ? null : token;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Appends the teacher's instructions to the END of an existing system-message
 * `content`, handling both the string form and OpenAI's content-parts array form.
 * Falls back to the instructions alone when there is no usable existing content.
 */
function appendInstructions(existing: unknown, instructions: string): unknown {
  if (typeof existing === "string") {
    return existing.trim() === "" ? instructions : `${existing}\n\n${instructions}`;
  }
  if (Array.isArray(existing)) {
    return [...existing, { type: "text", text: instructions }];
  }
  return instructions;
}

/**
 * Builds the upstream Chat Completions body from the client's body: PIN the model and
 * fold in the teacher's system prompt. The teacher's instructions are appended to the
 * END of the client's LAST `system` or `developer` message (OpenAI's newer name for the
 * same role), so the teacher has the final word: a client cannot smuggle a later one
 * after the teacher's to override it. The merged message is always sent as `system`, so
 * the teacher's instructions never depend on a provider supporting `developer`. If the
 * client sent neither, a leading `system` message carrying only the teacher's
 * instructions is added. Everything else (messages, tools, tool_choice, temperature,
 * stream, …) passes through verbatim, so client-side tools and streaming are all
 * preserved.
 *
 * A `reasoning` level (the effective activity/code setting) is pinned exactly like
 * `model` — it OVERWRITES whatever the client sent as `reasoning_effort`. Without one
 * the client's own `reasoning_effort` passes through untouched, like any other parameter.
 */
export function buildUpstreamChatBody(
  clientBody: Record<string, unknown>,
  opts: { instructions: string; model: string; reasoning?: ReasoningLevel },
): Record<string, unknown> {
  const clientMessages = Array.isArray(clientBody.messages) ? clientBody.messages : [];
  const systemIndex = clientMessages.findLastIndex(
    (m) => isRecord(m) && (m.role === "system" || m.role === "developer"),
  );

  let messages: unknown[];
  if (systemIndex === -1) {
    // Neither role from the client: add a message carrying just the teacher's prompt.
    messages = [{ role: "system", content: opts.instructions }, ...clientMessages];
  } else {
    // Append the teacher's prompt to the end of the client's LAST system or developer
    // message, so no client-supplied one can follow (and override) the teacher's.
    const existing = clientMessages[systemIndex] as Record<string, unknown>;
    messages = [...clientMessages];
    messages[systemIndex] = {
      ...existing,
      role: "system",
      content: appendInstructions(existing.content, opts.instructions),
    };
  }

  const upstream: Record<string, unknown> = { ...clientBody, model: opts.model, messages };
  if (opts.reasoning) upstream.reasoning_effort = opts.reasoning;
  // When the client streams, ask the upstream to emit a final usage chunk so the
  // route can meter tokens (non-streamed responses already carry `usage`). Any
  // client-supplied `stream_options` are preserved.
  if (clientBody.stream === true) {
    const existing = isRecord(clientBody.stream_options) ? clientBody.stream_options : {};
    upstream.stream_options = { ...existing, include_usage: true };
  }
  return upstream;
}

/** Token usage read back from an upstream Chat Completions response. */
export interface CodingUsage {
  /** `prompt_tokens` — the TOTAL input (cached + new). */
  inputTokens: number;
  /** `prompt_tokens_details.cached_tokens` — the prefix-cache-hit subset of the input. */
  cachedInputTokens: number;
  /** `completion_tokens` — includes reasoning tokens. */
  outputTokens: number;
}

function usageFromJson(text: string): CodingUsage | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !isRecord(parsed.usage)) return null;
  const usage = parsed.usage;
  const inputTokens = typeof usage.prompt_tokens === "number" ? usage.prompt_tokens : 0;
  const outputTokens = typeof usage.completion_tokens === "number" ? usage.completion_tokens : 0;
  const details = isRecord(usage.prompt_tokens_details) ? usage.prompt_tokens_details : undefined;
  const cachedInputTokens =
    details && typeof details.cached_tokens === "number" ? details.cached_tokens : 0;
  if (inputTokens === 0 && outputTokens === 0) return null;
  return { inputTokens, cachedInputTokens, outputTokens };
}

/**
 * Extracts token usage from a full Chat Completions response body — the streamed
 * SSE form (the LAST `data:` line carrying `usage`, emitted by
 * `stream_options.include_usage`) or the non-streamed JSON form (top-level
 * `usage`). Pure, so it unit-tests over a fake body; returns null when absent.
 */
export function extractCodingUsage(bodyText: string, isStream: boolean): CodingUsage | null {
  if (!isStream) return usageFromJson(bodyText);
  let found: CodingUsage | null = null;
  for (const line of bodyText.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:")) continue;
    const payload = trimmed.slice("data:".length).trim();
    if (payload === "" || payload === "[DONE]") continue;
    const u = usageFromJson(payload);
    if (u) found = u; // last usage chunk wins
  }
  return found;
}

// ---- youth protection (docs/youth-protection.md) ----------------------------------

/** The text of a Chat Completions message: string content, or its `text` parts. */
function chatMessageText(message: unknown): string {
  if (!isRecord(message)) return "";
  const { content } = message;
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .flatMap((part) =>
      isRecord(part) && part.type === "text" && typeof part.text === "string" ? [part.text] : [],
    )
    .join("\n");
}

function chatMessageRole(message: unknown): string {
  return isRecord(message) && typeof message.role === "string" ? message.role : "";
}

/** How `dropBlockedExchanges` reads a Chat Completions message. */
export const chatMessageView = { role: chatMessageRole, text: chatMessageText };

/**
 * The student message to screen: the last `user` message with text, unless a `tool`
 * message follows it. An agent loop sends many requests per human turn, and all but
 * the first carry tool results after the student's message, so only the human turn is
 * screened. Anything else after it (a client's system reminder, a hand-crafted
 * assistant message) does not exempt it. Null when there is nothing to screen.
 */
export function studentMessage(
  messages: readonly unknown[],
): { text: string; index: number } | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const role = chatMessageRole(messages[i]);
    if (role === "tool") return null;
    if (role !== "user") continue;
    const text = chatMessageText(messages[i]);
    return text.trim() === "" ? null : { text, index: i };
  }
  return null;
}

/** The text of the nearest assistant message before `messages[index]`, as context. */
export function previousAssistantText(
  messages: readonly unknown[],
  index: number,
): string | undefined {
  for (let i = index - 1; i >= 0; i--) {
    if (chatMessageRole(messages[i]) !== "assistant") continue;
    const text = chatMessageText(messages[i]);
    if (text.trim()) return text;
  }
  return undefined;
}

/**
 * A valid Chat Completions answer carrying the block text, in the form the client
 * asked for: a JSON `chat.completion`, or a short SSE stream (the text, a
 * `finish_reason: "stop"` chunk, a zero usage chunk when the client asked for usage,
 * `[DONE]`). No model ran, so nothing is metered.
 */
export function blockedCompletion(
  text: string,
  opts: { clientBody: Record<string, unknown>; model: string; id: string; created: number },
): { contentType: string; body: string } {
  const { id, created, model } = opts;
  const usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  if (opts.clientBody.stream !== true) {
    return {
      contentType: "application/json",
      body: JSON.stringify({
        id,
        object: "chat.completion",
        created,
        model,
        choices: [
          {
            index: 0,
            message: { role: "assistant", content: text },
            finish_reason: "stop",
            logprobs: null,
          },
        ],
        usage,
      }),
    };
  }
  const chunk = (choices: unknown[], extra: Record<string, unknown> = {}) =>
    `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created, model, choices, ...extra })}\n\n`;
  const options = opts.clientBody.stream_options;
  const wantsUsage = isRecord(options) && options.include_usage === true;
  return {
    contentType: "text/event-stream",
    body:
      chunk([{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }]) +
      chunk([{ index: 0, delta: {}, finish_reason: "stop" }]) +
      (wantsUsage ? chunk([], { usage }) : "") +
      "data: [DONE]\n\n",
  };
}
