import type { MastraDBMessage } from "@mastra/core/memory";
import type { InputProcessor } from "@mastra/core/processors";
import { dropBlockedExchanges, type MessageView } from "@/lib/youth-protection/blocked";
import type { Surface } from "@/lib/youth-protection/rules";
import { blockMessageOf, screen, youthProtection } from "@/lib/youth-protection/screen";

// The youth protection check on the student chats (docs/youth-protection.md): every
// student-facing memory-backed agent (tutor, writing, quiz discussion) carries this
// input processor, which `app/mastra/agents.unit.test.ts` asserts.
//
// `processInput` runs once per run, after the memory processors have recalled the
// thread ("[Memory Processors] → [Your inputProcessors]", @mastra/core processors
// docs), so `messages` is the recalled window plus the client's new messages, newest
// last. It:
//
// 1. drops every earlier blocked exchange the client re-sent (lib/youth-protection/
//    blocked.ts), which also keeps it out of what memory stores;
// 2. screens the newest message ONLY when it is a user message with text: a run whose
//    newest message is a tool result (the writing chat's `getCurrentText` round trip)
//    or an assistant message passes, and so does a photo-only message (no text to
//    judge; photos are not screened);
// 3. on a block, calls `abort()` with the block text. Mastra turns that into a
//    `tripwire` chunk, which `@ag-ui/mastra` hands the chat as a plain assistant text
//    part (no RUN_ERROR); the model is never called, and an input abort stores
//    nothing, so a reload no longer shows the exchange.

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

const view: MessageView<MastraDBMessage> = { role: (m) => m.role, text: messageText };

/** The text of the nearest assistant message before the newest message. */
function previousAssistantText(messages: readonly MastraDBMessage[]): string | undefined {
  for (let i = messages.length - 2; i >= 0; i--) {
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
    async processInput({ messages, abort }) {
      const kept = dropBlockedExchanges(messages, view, youthProtection().blockTexts());
      const newest = kept.at(-1);
      if (newest?.role === "user") {
        const text = messageText(newest);
        if (text.trim()) {
          const result = await screen({ text, previous: previousAssistantText(kept), surface });
          const message = blockMessageOf(result);
          if (message) abort(message);
        }
      }
      return kept === messages ? messages : [...kept];
    },
  };
}
