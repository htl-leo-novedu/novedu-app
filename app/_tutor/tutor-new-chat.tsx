"use client";

import type { UIMessage } from "ai";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import type { ChatToolPart } from "@/components/chat/chat-message";
import { NoveduChat } from "@/components/chat/novedu-chat";
import { MediaNotice } from "@/components/media-notice";
import { ReportButton } from "@/components/report-button";
import { LoadingPanel } from "@/components/spinner";
import { BOARD_TOOL_NAME } from "@/lib/board";
import { buildRuntimeHeaders } from "@/lib/runtime-headers";
import { resumeTutorThread } from "@/lib/tutor-actions";
import { readTutorThread, removeTutorThread, writeTutorThread } from "@/lib/tutor-thread-storage";
import type { ExampleQuestion } from "@/lib/tutors";
import { BoardFrameFromUi, BoardPill } from "./board/board-frame";
import { ExampleQuestions } from "./example-questions";
import { PreviousConversationsButton } from "./previous-conversations-button";
import { StartOverButton } from "./start-over-button";

// The tutor on the new chat (docs/chat.md), for a user who switched on "New chat
// (preview)" in Settings; `app/[code]/render-tutor.tsx` picks this shell or the
// CopilotKit one (app/tutor-chat.tsx). Everything the tutor has, without the
// CopilotKit workarounds:
//
// - THE THREAD is the one piece of server state this shell owns after mount. The
//   props only seed it; Start over, a resume and a reopened conversation swap in
//   another (threadId, threadToken) pair, and the headers, the report target and
//   the chat (keyed by thread) all follow it.
// - RESUME ON RELOAD: this tab's thread pair in `sessionStorage` under the new
//   chat's own key (lib/tutor-thread-storage.ts), so the two chats never resume
//   each other's thread. Storage exists only in the browser, so an effect decides
//   after mount: a stored pair goes to `resumeTutorThread` with `withMessages`,
//   which applies the resume rules and returns the conversation; a refusal or a
//   thrown action falls back to the server-minted thread from the props.
// - PREVIOUS CONVERSATIONS (per-user tutors) and START OVER reuse the CopilotKit
//   shell's buttons; a reopened conversation arrives with its messages.
// - THE WELCOME SCREEN (title, description, example questions that fill the
//   input) shows while the conversation is empty.
// - THE BOARD, for a tutor granted the `board` tool: the pane derives its drawing
//   from the chat's `board` tool parts, live and restored alike, and each reply
//   that drew shows its marker through the tool renderer below.

/** The conversation the chat runs on, with the messages it starts from. */
interface ChatThread {
  threadId: string;
  threadToken: string;
  messages: UIMessage[];
}

type ThreadPhase =
  | { kind: "deciding" }
  | { kind: "resuming" }
  | { kind: "ready"; thread: ChatThread };

/** The chat marker under a reply that drew (the board's own rule decides which call shows it). */
function BoardToolPart({ part }: { part: ChatToolPart }) {
  return part.state === "output-available" ? <BoardPill toolCallId={part.toolCallId} /> : null;
}

const BOARD_RENDERERS = { [BOARD_TOOL_NAME]: BoardToolPart };

function renderBoardFrame(chat: ReactNode, messages: UIMessage[]) {
  return <BoardFrameFromUi messages={messages}>{chat}</BoardFrameFromUi>;
}

const DEFAULT_GREETING = "How can I help you today?";

export function TutorNewChat({
  code,
  threadId,
  threadToken,
  imageInput,
  title,
  description,
  exampleQuestions = [],
  historyEnabled = false,
  board = false,
  media = false,
}: {
  /** The code the chat was opened with. */
  code: string;
  /** The server-minted thread for this page load; resume or Start over replace it. */
  threadId: string;
  /** Its ownership token. */
  threadToken: string;
  /** Tutor `llm.imageInput`: students may attach photos. */
  imageInput: boolean;
  /** Tutor `title`: replaces the default greeting. */
  title?: string;
  /** Tutor `description`, below the greeting. */
  description: string;
  /** ≤5 questions, sampled server-side; a click fills the input. */
  exampleQuestions?: ExampleQuestion[];
  /** A per-user tutor: "Previous conversations" and the per-user Start-over wording. */
  historyEnabled?: boolean;
  /** The tutor has the `board` tool: the chat gets the board pane. */
  board?: boolean;
  media?: boolean;
}) {
  const [phase, setPhase] = useState<ThreadPhase>({ kind: "deciding" });
  const thread = phase.kind === "ready" ? phase.thread : null;

  useEffect(() => {
    let cancelled = false;
    const minted: ChatThread = { threadId, threadToken, messages: [] };
    const adoptMinted = () => {
      writeTutorThread(code, minted, "new");
      setPhase({ kind: "ready", thread: minted });
    };

    const stored = readTutorThread(code, "new");
    if (!stored) {
      adoptMinted();
      return;
    }
    setPhase({ kind: "resuming" });
    // Any failure, a network error included, starts fresh.
    Promise.resolve()
      .then(() => resumeTutorThread({ code, ...stored, withMessages: true }))
      .catch(() => ({ ok: false as const }))
      .then((result) => {
        if (cancelled) return;
        if (result.ok) {
          setPhase({ kind: "ready", thread: { ...stored, messages: result.messages ?? [] } });
        } else {
          removeTutorThread(code, "new");
          adoptMinted();
        }
      });
    return () => {
      cancelled = true;
    };
  }, [code, threadId, threadToken]);

  /** Swaps the chat onto another thread and remembers it for this tab. */
  function switchThread(next: ChatThread) {
    writeTutorThread(code, next, "new");
    setPhase({ kind: "ready", thread: next });
  }

  const currentToken = thread?.threadToken ?? "";
  const headers = useMemo(() => buildRuntimeHeaders(code, currentToken), [code, currentToken]);

  if (!thread) {
    return phase.kind === "resuming" ? (
      <LoadingPanel label="Restoring your conversation…" />
    ) : (
      <div className="flex-1" aria-busy="true" />
    );
  }

  return (
    <>
      {/* The report always targets the CURRENT conversation; its server action
          re-verifies the token over (code, userId, threadId). */}
      <div className="mx-5 mb-2 flex shrink-0 items-center justify-end gap-2">
        {historyEnabled ? (
          <PreviousConversationsButton
            code={code}
            currentThreadId={thread.threadId}
            withMessages
            onOpened={(next) => switchThread({ ...next, messages: next.messages ?? [] })}
          />
        ) : null}
        <StartOverButton
          code={code}
          historyEnabled={historyEnabled}
          onStarted={(next) => switchThread({ ...next, messages: [] })}
        />
        <ReportButton
          target={{
            kind: "chat",
            code,
            threadId: thread.threadId,
            threadToken: thread.threadToken,
          }}
        />
      </div>

      <NoveduChat
        // Another thread is another chat: the remount discards the message list.
        key={thread.threadId}
        threadId={thread.threadId}
        headers={headers}
        initialMessages={thread.messages}
        origin="tutor chat"
        photos={imageInput}
        composerNote={media ? <MediaNotice compact /> : undefined}
        toolProgress={media ? { create_media: "Writing your podcast…" } : undefined}
        toolRenderers={board ? BOARD_RENDERERS : undefined}
        frame={board ? renderBoardFrame : undefined}
        welcome={(fill) => (
          <TutorWelcome
            title={title ?? DEFAULT_GREETING}
            description={description}
            exampleQuestions={exampleQuestions}
            onPick={fill}
          />
        )}
      />
    </>
  );
}

function TutorWelcome({
  title,
  description,
  exampleQuestions,
  onPick,
}: {
  title: string;
  description: string;
  exampleQuestions: ExampleQuestion[];
  onPick: (question: string) => void;
}) {
  return (
    <div data-testid="tutor-welcome" className="flex flex-col items-center pt-10 text-center">
      <h2 className="text-xl font-semibold tracking-tight">{title}</h2>
      {description ? (
        <p className="mx-auto mt-3 max-w-xl text-foreground/65">{description}</p>
      ) : null}
      <ExampleQuestions questions={exampleQuestions} onPick={onPick} />
    </div>
  );
}
