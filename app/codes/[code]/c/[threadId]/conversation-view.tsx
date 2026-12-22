"use client";

import type { UIMessage } from "ai";
import { ChatMessage } from "@/components/chat/chat-message";

// The teacher's read-only transcript: the chat's own `ChatMessage`
// (components/chat/chat-message.tsx), so text, math, code and photos look as in the
// live chat, with no input, no transport and no agent. Tool parts (a tutor's board
// calls) have no renderer here and show nothing.

const NO_TOOL_RENDERERS = {};

export function ConversationView({ messages }: { messages: UIMessage[] }) {
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-5 overflow-y-auto rounded-lg border border-foreground/15 p-4">
      {messages.map((message) => (
        <ChatMessage key={message.id} message={message} toolRenderers={NO_TOOL_RENDERERS} />
      ))}
    </div>
  );
}
