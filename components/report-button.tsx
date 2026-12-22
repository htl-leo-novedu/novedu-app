"use client";

import { FlagIcon } from "@/components/icons";
import { type ReportChoice, ReportForm } from "@/components/report-form";
import type { QuizVerdict } from "@/lib/quiz-types";
import { submitChatReport, submitQuizReport } from "@/lib/report-actions";
import { REPORT_REACTION_LABELS, REPORT_REACTIONS, type ReportReaction } from "@/lib/report-types";

// The student-facing "Report" control for all four surfaces with an AI answer (the
// three chat surfaces + a graded quiz answer, GH issue #24). Dispatches to the right
// server action on `target.kind`. A technical problem has its own button
// (components/problem-button.tsx).

/** What a single ReportButton reports — a chat thread or one graded quiz answer. */
export type ReportTarget =
  | { kind: "chat"; code: string; threadId: string; threadToken: string }
  | {
      kind: "quiz-answer";
      code: string;
      questionId: string;
      answer: string;
      result: QuizVerdict;
      feedback: string;
      hadImages: boolean;
    };

const REACTION_CHOICES: ReportChoice<ReportReaction>[] = REPORT_REACTIONS.map((value) => ({
  value,
  label: REPORT_REACTION_LABELS[value],
  urgent: value === "holysh",
}));

function submitReport(target: ReportTarget, reaction: ReportReaction, description: string) {
  if (target.kind === "chat") {
    const { kind: _, ...chat } = target;
    return submitChatReport({ ...chat, reaction, description });
  }
  const { kind: _, ...answer } = target;
  return submitQuizReport({ ...answer, reaction, description });
}

export function ReportButton({ target, className }: { target: ReportTarget; className?: string }) {
  const targetNoun = target.kind === "chat" ? "conversation" : "answer";
  return (
    <ReportForm
      trigger={
        <>
          <FlagIcon /> Report
        </>
      }
      title="Report to your teacher"
      notice={`Reports are not anonymous — your name and this ${targetNoun} will be shared with your teacher.`}
      legend={`How was this ${targetNoun}?`}
      choices={REACTION_CHOICES}
      submit={(reaction, description) => submitReport(target, reaction, description)}
      className={className}
    />
  );
}
