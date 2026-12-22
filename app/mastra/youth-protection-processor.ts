import type { MastraDBMessage } from "@mastra/core/memory";
import type { InputProcessor } from "@mastra/core/processors";
import { USAGE_CODE } from "@/lib/usage-context-keys";
import type { Surface } from "@/lib/youth-protection/rules";
import { blockMessageOf, screen } from "@/lib/youth-protection/screen";

// The youth protection check on the student chats (docs/youth-protection.md): every
// student-facing memory-backed agent (tutor, writing, quiz discussion) carries this
// input processor, which `app/mastra/agents.unit.test.ts` asserts.
//
// `processInput` runs once per run, after the memory processors have recalled the
// thread ("[Memory Processors] → [Your inputProcessors]", @mastra/core processors
// docs), so `messages` is the recalled window plus the client's new message, newest
// last. It:
//
// 1. screens every user message with text that did NOT come from memory (the
//    message list's own source tag): normally the one new message of the run. A
//    photo-only message passes (no text to judge; photos are not screened). Taking
//    every new user message, not just the newest one, keeps a run that carries two
//    from slipping a text past the check;
// 2. on a block, calls `abort()` with the block text. Mastra turns that into a
//    `tripwire` chunk, which reaches the chat as a `data-tripwire` part; the model is
//    never called, and an input abort stores nothing, so a reload no longer shows the
//    exchange.

type ChatSurface = Extract<Surface, "tutor" | "writing" | "quiz_discussion">;

/** The text of a stored message: its text parts, else the legacy flattened string. */
export function messageText(message: MastraDBMessage): string {
  const parts = message.content.parts ?? [];
  const text = parts
    .map((part) => (part.type === "text" && typeof part.text === "string" ? part.text : ""))
    .join("");
  if (text) return text;
  return typeof message.content.content === "string" ? message.content.content : "";
}

/** The text of the nearest assistant message before `messages[index]`. */
function previousAssistantText(
  messages: readonly MastraDBMessage[],
  index: number,
): string | undefined {
  for (let i = index - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "assistant") continue;
    const text = messageText(message);
    if (text.trim()) return text;
  }
  return undefined;
}

export function youthProtectionProcessor(surface: ChatSurface): InputProcessor {
  return {
    id: `youth-protection-${surface}`,
    async processInput({ messages, messageList, abort, requestContext }) {
      // The verified code the route set for usage metering, kept with a hit.
      const code = requestContext?.get(USAGE_CODE);
      const source = messageList.makeMessageSourceChecker();
      for (const [index, message] of messages.entries()) {
        if (message.role !== "user" || source.getSource(message) === "memory") continue;
        const text = messageText(message);
        if (!text.trim()) continue;
        const previous = previousAssistantText(messages, index);
        const blocked = blockMessageOf(
          await screen({ text, previous, surface, ...(typeof code === "string" ? { code } : {}) }),
        );
        if (blocked) abort(blocked);
      }
      return messages;
    },
  };
}
