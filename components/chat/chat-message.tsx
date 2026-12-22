"use client";

import type { UIMessage } from "ai";
import { type ComponentType, memo, useState } from "react";
import { BlockNotice } from "@/app/block-notice";
import { MarkdownRenderer } from "@/app/markdown-renderer";
import { ImageLightbox } from "@/components/image-lightbox";
import { cn } from "@/lib/utils";

// One chat message, part by part (docs/chat.md, "The component"). Parts render in
// stream order:
//
// - `text`: an assistant's through `MarkdownRenderer` (math, code blocks, no raw
//   HTML); a student's as plain text, as typed.
// - `file` (an image): the student's photo as a thumbnail. `<img src>` with the
//   data URL the student sent, never inline markup; a click opens it in the
//   shared `ImageLightbox`.
// - `reasoning`: a collapsed, muted block. Only an effective teacher's stream
//   carries one (the route's `sendReasoning`), and it is never stored, so a
//   restored conversation has none.
// - a tool part (`tool-<name>` or `dynamic-tool`): through the module's renderer
//   for that tool name; a tool without one shows nothing.
// - `data-tripwire`: the youth protection block. The input processor aborted the
//   run before any model call and Mastra stores nothing, so the block text (the
//   tripwire's `reason`, a fixed text from the rules) is all the reply there is;
//   it renders as the block notice, not as a reply with a copy toolbar.
// - anything else (`step-start`, other data parts): nothing.
//
// Memoized per message: `useChat` replaces only the streaming message's object,
// so a long conversation re-renders one message per chunk, not all of them.

/** A tool part as the AI SDK hands it over (static `tool-<name>` or `dynamic-tool`). */
export type ChatToolPart = Extract<UIMessage["parts"][number], { toolCallId: string }>;

/** Renders one tool part; the map key is the tool's name. */
export type ToolRenderer = ComponentType<{ part: ChatToolPart }>;

export type ToolRenderers = Readonly<Record<string, ToolRenderer>>;

function toolName(part: ChatToolPart): string {
  return part.type === "dynamic-tool" ? part.toolName : part.type.slice("tool-".length);
}

/** The block text a tripwire part carries, or null. */
function tripwireText(part: UIMessage["parts"][number]): string | null {
  if (part.type !== "data-tripwire") return null;
  const data = (part as { data?: unknown }).data;
  const reason =
    typeof data === "object" && data !== null ? (data as { reason?: unknown }).reason : undefined;
  return typeof reason === "string" && reason.trim() ? reason : null;
}

function AssistantParts({
  message,
  toolRenderers,
}: {
  message: UIMessage;
  toolRenderers: ToolRenderers;
}) {
  return message.parts.map((part, index) => {
    // Parts have no id of their own; their position in a message never changes.
    const key = `${message.id}-${index}`;
    if (part.type === "text") {
      return part.text ? <MarkdownRenderer key={key} content={part.text} /> : null;
    }
    if (part.type === "reasoning") {
      return part.text ? (
        <details
          key={key}
          data-testid="chat-reasoning"
          className="rounded-lg border border-foreground/10 px-3 py-2 text-sm text-foreground/65"
        >
          <summary className="cursor-pointer select-none">Thinking</summary>
          <p className="mt-2 whitespace-pre-wrap">{part.text}</p>
        </details>
      ) : null;
    }
    const blocked = tripwireText(part);
    if (blocked) return <BlockNotice key={key} text={blocked} />;
    if ("toolCallId" in part) {
      const Renderer = toolRenderers[toolName(part)];
      return Renderer ? <Renderer key={key} part={part} /> : null;
    }
    return null;
  });
}

/** A student's photo: a thumbnail button that opens the full image in the lightbox. */
function UserPhoto({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="View larger image"
        className="block cursor-zoom-in leading-none focus-visible:rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground/45"
        onClick={() => setOpen(true)}
      >
        {/* biome-ignore lint/performance/noImgElement: a data: URL the student sent, shown as sent. */}
        <img
          src={url}
          alt="Sent with this message"
          data-testid="chat-user-photo"
          className="max-h-40 max-w-48 rounded-lg border border-foreground/15 object-cover"
        />
      </button>
      <ImageLightbox
        image={{ url, alt: "Sent with this message" }}
        open={open}
        onClose={() => setOpen(false)}
      />
    </>
  );
}

function UserParts({ message }: { message: UIMessage }) {
  // Photos never move within their message, and two may be identical: position keys.
  const photos = message.parts
    .filter((part) => part.type === "file")
    .map((part, index) => ({ url: part.url, key: `${message.id}-photo-${index}` }));
  const text = message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("");
  return (
    <div className="flex max-w-[85%] flex-col items-end gap-2">
      {photos.length > 0 ? (
        <div className="flex flex-wrap justify-end gap-2">
          {photos.map((photo) => (
            <UserPhoto key={photo.key} url={photo.url} />
          ))}
        </div>
      ) : null}
      {text ? (
        <p className="rounded-2xl bg-foreground/10 px-4 py-2 wrap-anywhere whitespace-pre-wrap">
          {text}
        </p>
      ) : null}
    </div>
  );
}

export const ChatMessage = memo(function ChatMessage({
  message,
  toolRenderers,
}: {
  message: UIMessage;
  toolRenderers: ToolRenderers;
}) {
  const isUser = message.role === "user";
  return (
    <div
      data-testid={isUser ? "chat-user-message" : "chat-assistant-message"}
      data-message-id={message.id}
      className={cn("flex flex-col gap-2", isUser ? "items-end" : "items-stretch wrap-break-word")}
    >
      {isUser ? (
        <UserParts message={message} />
      ) : (
        <AssistantParts message={message} toolRenderers={toolRenderers} />
      )}
    </div>
  );
});
