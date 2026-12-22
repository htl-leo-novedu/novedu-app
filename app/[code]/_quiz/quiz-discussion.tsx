"use client";

import type { UIMessage } from "ai";
import { NoveduChat } from "@/components/chat/novedu-chat";
import { ReportButton } from "@/components/report-button";
import { buildVerdictSeed } from "@/lib/quiz-discussion-prompt";
import type { QuizVerdict } from "@/lib/quiz-types";
import {
  RUNTIME_CODE_HEADER,
  RUNTIME_THREAD_TOKEN_HEADER,
  type RuntimeHeaders,
} from "@/lib/runtime-headers";

// The opt-in per-question discussion chat, mounted in a modal dialog over the quiz
// page. `startDiscussion` minted the thread and stored the question, the answer and
// the verdict in its memory, where the discussion agent recalls them. The dialog
// opens with the same three as visible messages, built here from what the runner
// already shows: only the student's own new messages are ever sent. The question is
// its plain text, so the words of listening material never appear.
//
// Keyed by threadId: a discussion of another question is a fresh chat.

/** The messages the discussion opens with: the question, the answer, the verdict. */
export function openingMessages(input: {
  question: string;
  answer: string;
  /** The answer's photos as data URLs. */
  images: string[];
  result: QuizVerdict;
  feedback: string;
}): UIMessage[] {
  return [
    { id: "question", role: "assistant", parts: [{ type: "text", text: input.question }] },
    {
      id: "answer",
      role: "user",
      parts: [
        ...input.images.map((url) => ({
          type: "file" as const,
          mediaType: url.slice("data:".length, url.indexOf(";")),
          url,
        })),
        ...(input.answer ? [{ type: "text" as const, text: input.answer }] : []),
      ],
    },
    {
      id: "verdict",
      role: "assistant",
      parts: [{ type: "text", text: buildVerdictSeed(input.result, input.feedback) }],
    },
  ];
}

export function QuizDiscussion({
  threadId,
  headers,
  initialMessages,
}: {
  threadId: string;
  /** The quiz code and the thread-ownership token, re-verified on every request. */
  headers: RuntimeHeaders;
  initialMessages: UIMessage[];
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="discussion-body">
      <div className="flex shrink-0 justify-end px-4 pt-3">
        <ReportButton
          target={{
            kind: "chat",
            code: headers[RUNTIME_CODE_HEADER],
            threadId,
            threadToken: headers[RUNTIME_THREAD_TOKEN_HEADER],
          }}
        />
      </div>
      <NoveduChat
        key={threadId}
        threadId={threadId}
        headers={headers}
        initialMessages={initialMessages}
        origin="quiz discussion"
      />
    </div>
  );
}
