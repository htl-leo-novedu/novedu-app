"use client";

import { type RefObject, useMemo } from "react";
import { createChatTransport } from "@/components/chat/chat-transport";
import { NoveduChat } from "@/components/chat/novedu-chat";
import { ReportButton } from "@/components/report-button";
import { RUNTIME_THREAD_TOKEN_HEADER, type RuntimeHeaders } from "@/lib/runtime-headers";

// The writing module's feedback chat: the shared `NoveduChat` (docs/chat.md) with the
// report button above it.
//
// THE DRAFT travels with every message: the transport reads the editor's text at the
// moment of sending, and the agent's `getCurrentText` tool returns it
// (app/mastra/writing-agents.ts). So the assistant sees the current text without the
// student pasting it into the chat, and there is no tool that could change it.
//
// The activity title and description live on the editor pane; the chat pane carries
// only the conversation.
export function WritingChat({
  code,
  threadId,
  runtimeHeaders,
  currentTextRef,
}: {
  /** The code the activity was opened with. */
  code: string;
  /**
   * Server-generated Mastra thread id, signed into the `x-thread-token` header; the
   * chat route rejects any other threadId for this session.
   */
  threadId: string;
  runtimeHeaders: RuntimeHeaders;
  /** The live editor text, kept current by the parent surface. */
  currentTextRef: RefObject<string>;
}) {
  const transport = useMemo(
    () =>
      createChatTransport({
        threadId,
        headers: runtimeHeaders,
        getDraft: () => currentTextRef.current,
      }),
    [threadId, runtimeHeaders, currentTextRef],
  );
  return (
    <>
      <div className="flex shrink-0 justify-end px-4 pt-3">
        <ReportButton
          target={{
            kind: "chat",
            code,
            threadId,
            threadToken: runtimeHeaders[RUNTIME_THREAD_TOKEN_HEADER],
          }}
        />
      </div>
      <NoveduChat
        key={threadId}
        threadId={threadId}
        headers={runtimeHeaders}
        transport={transport}
        origin="writing chat"
        welcome={() => (
          <p className="pt-10 text-center text-foreground/65">
            Ask for feedback on your text. The assistant can read your current draft.
          </p>
        )}
      />
    </>
  );
}
