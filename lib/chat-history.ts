import { toAISdkMessages } from "@mastra/ai-sdk/ui";
import type { UIMessage } from "ai";
import { mastra } from "@/app/mastra";
import { BOARD_TOOL_NAME, isAppliedResult } from "@/lib/board/calls";
import { collapseReplayedRuns } from "@/lib/conversation-collapse";
import { reportStoreFailure } from "@/lib/store-failure";
import { THREAD_ID_PATTERN } from "@/lib/thread-token";

// The new chat's load path (docs/chat.md, "History"): a stored thread as the
// `UIMessage[]` that `NoveduChat` (components/chat/) takes as its initial
// messages. Mastra memory is the only history; there is no connect and no replay.
//
// The caller has already decided that the session user may see this thread (the
// tutor's resume and open actions apply lib/tutor-history-gate.ts after the thread
// token proved the pair); this module only reads, through the agent's memory with
// the code as the resource, so a thread of another code yields nothing.
//
// ALLOWLIST, NOT PASSTHROUGH. `toAISdkMessages()` returns the stored rows
// verbatim, and they carry what the browser must not get: an `error` part holding
// the upstream error message of a failed turn, `metadata` with the provider and
// model id, and on user rows the thread and resource ids. So only these parts
// survive, each rebuilt from its known fields:
//
// - `text` (non-empty);
// - `file` with an image media type and a `data:` URL (the student's photos);
// - `step-start` (the AI SDK's step boundary, harmless and kept for shape);
// - a `board` tool part whose output says `ok: true`. "Applied" is judged on the
//   output, the rule `appliedBoardInvocation` uses for stored rows
//   (lib/board/calls.ts), NOT on the part's state: a rejected board call converts
//   to `output-available` too, with `output.ok: false`.
//
// Metadata is dropped wholesale, and a message left with no part (a failed turn's
// lone error part) is dropped. Reasoning is never stored, so none comes back.
//
// Threads the CopilotKit chat wrote before the switch convert 1:1 (ids and order
// kept), but older ones hold telescoped re-sent history; `collapseReplayedRuns`
// with a part-based key removes it, as it does for the teacher's transcript.
//
// SERVER-ONLY: reads Mastra memory.

/** One part a restored conversation may carry. */
type AllowedPart = UIMessage["parts"][number];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The tool name a UI tool part is for: `tool-<name>`, or a dynamic tool's `toolName`. */
export function toolNameOf(part: { type: string; toolName?: unknown }): string | null {
  if (part.type.startsWith("tool-")) return part.type.slice("tool-".length);
  if (part.type === "dynamic-tool" && typeof part.toolName === "string") return part.toolName;
  return null;
}

function allowPart(part: unknown): AllowedPart | null {
  if (!isObject(part) || typeof part.type !== "string") return null;
  if (part.type === "text") {
    return typeof part.text === "string" && part.text !== ""
      ? { type: "text", text: part.text }
      : null;
  }
  if (part.type === "file") {
    const { mediaType, url } = part;
    return typeof mediaType === "string" &&
      mediaType.startsWith("image/") &&
      typeof url === "string" &&
      url.startsWith("data:image/")
      ? { type: "file", mediaType, url }
      : null;
  }
  if (part.type === "step-start") return { type: "step-start" };
  if (toolNameOf(part as { type: string; toolName?: unknown }) === BOARD_TOOL_NAME) {
    if (
      part.state !== "output-available" ||
      typeof part.toolCallId !== "string" ||
      !isAppliedResult(part.output)
    ) {
      return null;
    }
    return {
      type: `tool-${BOARD_TOOL_NAME}`,
      toolCallId: part.toolCallId,
      state: "output-available",
      input: part.input,
      output: part.output,
    };
  }
  return null;
}

/** What one message shows, for the collapse: its role and its kept parts. */
function partKey(message: UIMessage): string {
  const parts = message.parts.map((part) => {
    if (part.type === "text") return `t:${part.text}`;
    if (part.type === "file") return `i:${part.url}`;
    if ("toolCallId" in part) return `b:${part.toolCallId}`;
    return "";
  });
  return `${message.role} ${parts.join("")}`;
}

/**
 * Converted rows through the allowlist above, then the replay collapse. Pure;
 * exported for the unit test.
 */
export function allowlistChatMessages(messages: readonly unknown[]): UIMessage[] {
  const kept: UIMessage[] = [];
  for (const message of messages) {
    if (!isObject(message) || typeof message.id !== "string") continue;
    if (message.role !== "user" && message.role !== "assistant") continue;
    const rawParts = Array.isArray(message.parts) ? message.parts : [];
    const parts = rawParts.map(allowPart).filter((part): part is AllowedPart => part !== null);
    if (!parts.some((part) => part.type !== "step-start")) continue;
    kept.push({ id: message.id, role: message.role, parts });
  }
  return collapseReplayedRuns(kept, partKey);
}

/**
 * The thread's whole conversation, oldest first, ready for `useChat`. `[]` for a
 * thread with no messages, `undefined` on a read failure or a malformed thread
 * id. Never throws.
 */
export async function loadChatHistory(input: {
  /** The module's chat agent, whose memory holds the thread. */
  agentId: Parameters<typeof mastra.getAgentById>[0];
  code: string;
  threadId: string;
}): Promise<UIMessage[] | undefined> {
  if (!THREAD_ID_PATTERN.test(input.threadId)) return undefined;
  try {
    const memory = await mastra.getAgentById(input.agentId).getMemory();
    if (!memory) return undefined;
    const thread = await memory.getThreadById({ threadId: input.threadId });
    // No thread yet (nothing was sent), or a thread of another code.
    if (!thread) return [];
    if (thread.resourceId !== input.code) return undefined;
    const { messages } = await memory.recall({
      threadId: input.threadId,
      resourceId: input.code,
      perPage: false,
      orderBy: { field: "createdAt", direction: "ASC" },
    });
    return allowlistChatMessages(toAISdkMessages(messages, { version: "v6" }));
  } catch (error) {
    reportStoreFailure("chat-history", "loading a conversation", error);
    return undefined;
  }
}

/**
 * Where a message id the browser sent is already stored, read before a run:
 *
 * - `"new"`: nowhere; the message is new and counts as one;
 * - `"retry"`: as a user message of this very thread; a retry, which Mastra
 *   answers from its stored copy and which is not counted again;
 * - `"taken"`: anywhere else, another thread or an assistant row. Mastra's store
 *   saves by id with an upsert that also moves the row's thread, so running it
 *   would take that row over; the route refuses it.
 *
 * Decided here, never from the client's `trigger`. `undefined` on a read
 * failure. Never throws.
 */
export async function storedMessagePlace(
  messageId: string,
  threadId: string,
): Promise<"new" | "retry" | "taken" | undefined> {
  try {
    const storage = mastra.getStorage();
    const memory = storage ? await storage.getStore("memory") : undefined;
    if (!memory) return undefined;
    const { messages } = await memory.listMessagesById({ messageIds: [messageId] });
    const stored = messages[0];
    if (!stored) return "new";
    return stored.threadId === threadId && stored.role === "user" ? "retry" : "taken";
  } catch (error) {
    reportStoreFailure("chat-history", "looking up a message id", error);
    return undefined;
  }
}
