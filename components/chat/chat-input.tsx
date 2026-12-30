"use client";

import type { FileUIPart } from "ai";
import { type ReactNode, useRef, useState } from "react";
import { ImageIcon, SendIcon, StopIcon, XIcon } from "@/components/icons";
import { ImageErrorNotice } from "@/components/image-error-notice";
import { IconButton } from "@/components/ui/icon-button";
import { MAX_IMAGES_PER_ANSWER } from "@/lib/answer-images";
import {
  IMAGE_ACCEPT_WITH_EXTENSIONS,
  type ImageDiagnostics,
  normalizeStudentImage,
} from "@/lib/image-normalize";
import { onChatEnter } from "@/lib/keyboard-shortcuts";
import { cn } from "@/lib/utils";

// The chat's input (docs/chat.md, "The component"): a textarea, the send and
// stop buttons, and, when the activity accepts photos, the photo picker.
//
// PHOTOS. Every picked file goes through `normalizeStudentImage` (decoded,
// straightened, bounded and re-encoded in the browser, lib/image-normalize.ts)
// before it can be sent. The normalizer enforces both limits: what may be PICKED
// (`MAX_RAW_IMAGE_BYTES`) and what may be SENT (`MAX_IMAGE_BYTES`, on its output).
// A photo goes out as a `file` part holding its data URL and media type, without
// the file name. A rejected file shows `ImageErrorNotice` with its copyable,
// content-free report; at most `MAX_IMAGES_PER_ANSWER` photos ride one message
// (the route enforces the same limit).

interface PendingPhoto {
  id: number;
  dataUrl: string;
  mediaType: "image/jpeg" | "image/png";
}

/** The accumulated upload notice: one sentence per rejected file, plus what we learned about each. */
interface UploadFailures {
  messages: string[];
  diagnostics: ImageDiagnostics[];
}

export interface ChatInputProps {
  /** The draft, owned by the chat so the welcome screen's example questions can fill it. */
  value: string;
  onChange: (value: string) => void;
  /** Sends the draft and the pending photos; the input clears itself after. */
  onSend: (text: string, files: FileUIPart[]) => void;
  /** Stops showing the running reply (the run itself finishes on the server). */
  onStop: () => void;
  /** A reply is being requested or streamed: Send turns into Stop. */
  running: boolean;
  /** Photo picking enabled (the activity's `llm.imageInput`). */
  photos: boolean;
  /** An optional control next to Send. */
  trailingControl?: ReactNode;
  /** Recorded in a photo failure's report. */
  photoOrigin: string;
}

let nextPhotoId = 0;

/** The filled look of the active send/stop button. */
const ACTIVE_BUTTON = "bg-foreground text-background not-disabled:hover:bg-foreground/90";

export function ChatInput({
  value,
  onChange,
  onSend,
  onStop,
  running,
  photos,
  trailingControl,
  photoOrigin,
}: ChatInputProps) {
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const [normalizing, setNormalizing] = useState(0);
  const [failures, setFailures] = useState<UploadFailures | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const canSend = !running && normalizing === 0 && (value.trim() !== "" || pending.length > 0);

  function send() {
    if (!canSend) return;
    onSend(
      value,
      pending.map((photo) => ({ type: "file", mediaType: photo.mediaType, url: photo.dataUrl })),
    );
    setPending([]);
  }

  function addFailure(message: string, diagnostics: ImageDiagnostics | null) {
    setFailures((prev) => ({
      messages: [...(prev?.messages ?? []), message],
      diagnostics: [...(prev?.diagnostics ?? []), ...(diagnostics ? [diagnostics] : [])],
    }));
  }

  async function pick(files: File[]) {
    // Photos still being prepared count too: a second pick may come before they land.
    const room = MAX_IMAGES_PER_ANSWER - pending.length - normalizing;
    const accepted = files.slice(0, Math.max(room, 0));
    if (files.length > accepted.length) {
      addFailure(`At most ${MAX_IMAGES_PER_ANSWER} photos per message.`, null);
    }
    setNormalizing((n) => n + accepted.length);
    for (const file of accepted) {
      const result = await normalizeStudentImage(file);
      setNormalizing((n) => n - 1);
      if (!result.ok) {
        addFailure(`${file.name}: ${result.message}`, result.diagnostics);
        continue;
      }
      const mediaType = result.mimeType === "image/png" ? "image/png" : "image/jpeg";
      setPending((prev) => [...prev, { id: nextPhotoId++, dataUrl: result.dataUrl, mediaType }]);
    }
  }

  return (
    <div className="flex shrink-0 flex-col gap-2 px-5 pb-4">
      {failures ? (
        <ImageErrorNotice
          diagnostics={failures.diagnostics}
          messages={failures.messages}
          onDismiss={() => setFailures(null)}
          origin={photoOrigin}
        />
      ) : null}
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2 rounded-2xl border border-foreground/25 bg-background px-3 py-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-ring">
        {pending.length > 0 || normalizing > 0 ? (
          <ul className="flex flex-wrap gap-2" aria-label="Photos to send">
            {pending.map((photo) => (
              <li key={photo.id} className="relative">
                {/* biome-ignore lint/performance/noImgElement: a data: URL preview of the normalized photo. */}
                <img
                  src={photo.dataUrl}
                  alt="To be sent"
                  data-testid="chat-pending-photo"
                  className="size-16 rounded-lg border border-foreground/15 object-cover"
                />
                <button
                  type="button"
                  aria-label="Remove photo"
                  onClick={() => setPending((prev) => prev.filter((p) => p.id !== photo.id))}
                  className="absolute -top-1.5 -right-1.5 inline-flex size-5 cursor-pointer items-center justify-center rounded-full border border-foreground/25 bg-background focus-visible:outline-2 focus-visible:outline-ring [&_svg]:size-3"
                >
                  <XIcon />
                </button>
              </li>
            ))}
            {normalizing > 0 ? (
              <li
                className="size-16 animate-pulse rounded-lg bg-foreground/10"
                aria-label="Preparing photo"
              />
            ) : null}
          </ul>
        ) : null}
        <textarea
          data-testid="chat-input"
          aria-label="Message"
          placeholder="Type a message…"
          rows={1}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onChatEnter(send)}
          className="field-sizing-content max-h-48 min-h-10 w-full resize-none bg-transparent py-2 outline-none placeholder:text-foreground/55"
        />
        <div className="flex items-center gap-2">
          {photos ? (
            <>
              <input
                ref={fileInput}
                type="file"
                accept={IMAGE_ACCEPT_WITH_EXTENSIONS}
                multiple
                hidden
                data-testid="chat-photo-input"
                onChange={(e) => {
                  const files = Array.from(e.target.files ?? []);
                  e.target.value = "";
                  void pick(files);
                }}
              />
              <IconButton
                aria-label="Add a photo"
                title="Add a photo"
                onClick={() => fileInput.current?.click()}
                disabled={pending.length + normalizing >= MAX_IMAGES_PER_ANSWER}
              >
                <ImageIcon />
              </IconButton>
            </>
          ) : null}
          <span className="flex-1" />
          {trailingControl}
          {running ? (
            <IconButton
              aria-label="Stop"
              title="Stop"
              data-testid="chat-stop"
              onClick={onStop}
              className={ACTIVE_BUTTON}
            >
              <StopIcon />
            </IconButton>
          ) : (
            <IconButton
              aria-label="Send"
              title="Send"
              data-testid="chat-send"
              onClick={send}
              disabled={!canSend}
              className={cn(canSend && ACTIVE_BUTTON)}
            >
              <SendIcon />
            </IconButton>
          )}
        </div>
      </div>
    </div>
  );
}
