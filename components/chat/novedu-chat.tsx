"use client";

import { useChat } from "@ai-sdk/react";
import { type ChatTransport, type FileUIPart, getToolName, isToolUIPart, type UIMessage } from "ai";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { bannerVariants } from "@/components/ui/banner";
import { Button } from "@/components/ui/button";
import type { RuntimeHeaders } from "@/lib/runtime-headers";
import type { TutorResponseStyle } from "@/lib/tutor-response-style";
import { cn } from "@/lib/utils";
import { ChatInput } from "./chat-input";
import { ChatMessage, type ToolRenderers } from "./chat-message";
import { ChatRejectedError, createChatTransport } from "./chat-transport";

// Novedu's own chat (docs/chat.md): the AI SDK's `useChat` against
// `POST /api/chat`, Mastra memory as the only history. One component for every
// module; a module shell passes its slots (welcome screen, tool renderers, photo
// switch, a frame around the chat) and stays thin.
//
// - INITIAL MESSAGES come from the server (`loadChatHistory`, through the page or
//   the module's resume and open actions). There is no connect and no replay: the
//   list `useChat` starts with is the conversation. The parent keys this component
//   by thread, so another thread is a fresh mount.
// - SENDING goes through the transport (components/chat/chat-transport.ts), which
//   posts only the new message. The `transport` prop replaces it: the writing chat
//   adds the student's draft, the component tests stream scripted chunks.
// - STOP only stops showing the reply: the route passes no abort signal, so the
//   run finishes and is stored on the server (docs/chat.md, "The route").
// - ERRORS: a rejection before the stream (closed code, wrong thread, message too
//   large, …) shows the route's own fixed message; a turn that fails inside the
//   stream shows a short line with Retry (`regenerate`, which re-sends the stored
//   user message). The server's error text never reaches this component: the
//   route's `onError` replaces it with a fixed text.

const GENERIC_FAILURE = "Something went wrong with this reply.";

export interface NoveduChatProps {
  /** The server-issued thread, signed into the `x-thread-token` header. */
  threadId: string;
  /** The code and thread-token headers, re-verified on every request. */
  headers: RuntimeHeaders;
  /** The conversation so far (`loadChatHistory`); empty for a fresh thread. */
  initialMessages?: UIMessage[];
  /** Replaces the default transport (writing's draft, the component tests' seam). */
  transport?: ChatTransport<UIMessage>;
  /**
   * Shown while there are no messages; `fill` writes a text into the input (an
   * example question).
   */
  welcome?: (fill: (text: string) => void) => ReactNode;
  /** Per tool name, how its tool parts render; a tool without one shows nothing. */
  toolRenderers?: ToolRenderers;
  /** A short note right above the input (the podcast storage notice). */
  composerNote?: ReactNode;
  /** A control next to Send. */
  composerControl?: ReactNode;
  /** The tutor style to send with this turn. */
  responseStyle?: TutorResponseStyle;
  /** Per tool name, what replaces "Generating…" while the model writes that call. */
  toolProgress?: Record<string, string>;
  /** The activity accepts photos (`llm.imageInput`). */
  photos?: boolean;
  /** Which surface this is, recorded in a photo failure's report. */
  origin: string;
  /** Wraps the chat with module chrome that reads the messages (the tutor's board). */
  frame?: (chat: ReactNode, messages: UIMessage[]) => ReactNode;
}

/**
 * Keeps the message list at the bottom while the reader is there. `pin` brings a
 * reader who scrolled up back down with the next message: their own, on sending.
 */
function useStickToBottom(dependency: unknown) {
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    return () => el.removeEventListener("scroll", onScroll);
  }, []);
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-run per content change.
  useEffect(() => {
    const el = ref.current;
    if (el && pinned.current) el.scrollTop = el.scrollHeight;
  }, [dependency]);
  return {
    ref,
    pin: () => {
      pinned.current = true;
    },
  };
}

export function NoveduChat({
  threadId,
  headers,
  initialMessages,
  transport,
  welcome,
  toolRenderers = {},
  composerNote,
  composerControl,
  responseStyle,
  toolProgress,
  photos = false,
  origin,
  frame,
}: NoveduChatProps) {
  const chatTransport = useMemo(
    () => transport ?? createChatTransport({ threadId, headers }),
    [transport, threadId, headers],
  );
  const { messages, sendMessage, regenerate, stop, status, error } = useChat({
    id: threadId,
    messages: initialMessages,
    transport: chatTransport,
  });
  const [draft, setDraft] = useState("");
  const running = status === "submitted" || status === "streaming";
  const { ref: scrollRef, pin } = useStickToBottom(messages);

  function send(text: string, files: FileUIPart[]) {
    setDraft("");
    pin();
    // The style belongs to the submitted user turn, so Retry can send it again.
    const message = { files, metadata: responseStyle };
    void sendMessage(text.trim() ? { ...message, text } : message);
  }

  const rejected = error instanceof ChatRejectedError ? error : null;
  // A rejection the server may answer differently next time (a 5xx) can be retried;
  // a closed code, a foreign thread or an oversized message cannot.
  const retryable = error !== undefined && (rejected === null || rejected.status >= 500);

  const last = messages.at(-1);
  const writing =
    last?.role === "assistant"
      ? last.parts
          .filter(isToolUIPart)
          .find((part) => part.state === "input-streaming" || part.state === "input-available")
      : undefined;
  const chat = (
    <div data-testid="novedu-chat" className="flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        data-testid="chat-messages"
        className="min-h-0 flex-1 [scrollbar-gutter:stable] overflow-y-auto px-5 pt-2 pb-4"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
          {messages.length === 0 && welcome ? welcome(setDraft) : null}
          {messages.map((message) => (
            <ChatMessage key={message.id} message={message} toolRenderers={toolRenderers} />
          ))}
          {running ? (
            <p data-testid="chat-generating-note" className="text-sm text-foreground/65">
              {(writing && toolProgress?.[getToolName(writing)]) || "Generating…"}
            </p>
          ) : null}
          {error ? (
            <div
              role="alert"
              data-testid="chat-error"
              className={cn(
                bannerVariants({ tone: "destructive" }),
                "flex flex-wrap items-center gap-3 py-2",
              )}
            >
              <p className="flex-1">{rejected ? rejected.message : GENERIC_FAILURE}</p>
              {retryable ? (
                <Button variant="outline" size="sm" onClick={() => void regenerate()}>
                  Retry
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
      {/* The same scrollbar gutter as the message list, so both columns line up where a
          scrollbar takes up width. The gutter needs `overflow`, which clips: `pt-1`
          leaves room for the input's focus ring. */}
      <div className="shrink-0 [scrollbar-gutter:stable] overflow-hidden pt-1">
        {composerNote}
        <ChatInput
          value={draft}
          onChange={setDraft}
          onSend={send}
          onStop={() => void stop()}
          running={running}
          photos={photos}
          trailingControl={composerControl}
          photoOrigin={origin}
        />
      </div>
    </div>
  );

  return frame ? frame(chat, messages) : chat;
}
