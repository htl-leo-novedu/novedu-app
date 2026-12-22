"use client";

import Link from "next/link";
import { type ComponentProps, type ReactNode, useState } from "react";
import { LocalTime } from "@/app/local-time";
import { MarkdownRenderer } from "@/app/markdown-renderer";
import { ExternalLinkIcon, EyeIcon } from "@/components/icons";
import { type RowActionItem, RowActions } from "@/components/list/row-actions";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { DIALOG_BODY, DialogShell } from "@/components/ui/dialog-shell";
import { type QuizVerdict, verdictLabel } from "@/lib/quiz-types";
import {
  PROBLEM_DURATION_LABELS,
  type ProblemDuration,
  REPORT_REACTION_LABELS,
  type ReportKind,
  type ReportReaction,
} from "@/lib/report-types";

// One inbox row's actions: "Open transcript" (a reported conversation) and "View
// details", a dialog with the full report. The whole snapshot already rides on the row
// (a report is self-contained — the quiz grader persists nothing), so this is a dialog,
// not a `/reports/[id]` route. Props are PLAIN serializable values passed from the
// server page — no React elements, no Dates.
//
// Trust boundary inside the dialog: the quiz QUESTION text (server-authoritative)
// and the FEEDBACK go through the sanitized MarkdownRenderer, but the STUDENT'S
// ANSWER is untrusted free text and renders as plain `whitespace-pre-wrap` — NEVER
// through markdown (no rehype-raw path can touch it).

type BadgeTone = NonNullable<ComponentProps<typeof Badge>["tone"]>;

// Reaction → badge tone: good→green, omg→purple, bad→orange,
// holysh→red solid (the urgent tier stands out). One definition shared by the
// inbox column (via <ReactionBadge>) and this dialog.
const REACTION_BADGE: Record<ReportReaction, { tone: BadgeTone; solid: boolean }> = {
  good: { tone: "green", solid: false },
  omg: { tone: "purple", solid: false },
  bad: { tone: "orange", solid: false },
  holysh: { tone: "red", solid: true },
};

/**
 * What the student picked, in both the inbox column and the detail dialog: the
 * reaction, or how long a technical problem had lasted.
 */
export function ReactionBadge({
  report: { reaction, duration },
}: {
  report: Pick<ReportDetail, "reaction" | "duration">;
}) {
  if (duration) return <Badge tone="neutral">{PROBLEM_DURATION_LABELS[duration]}</Badge>;
  if (!reaction) return null;
  const { tone, solid } = REACTION_BADGE[reaction];
  return (
    <Badge tone={tone} solid={solid} caps>
      {REPORT_REACTION_LABELS[reaction]}
    </Badge>
  );
}

/** The plain, serializable report shape the server page hands to the dialog. */
export interface ReportDetail {
  kind: ReportKind;
  /** `null` for a technical problem, which has a `duration` instead. */
  reaction: ReportReaction | null;
  duration: ProblemDuration | null;
  resolved: boolean;
  createdSeconds: number;
  /** The reporter's display name (falls back to the user id). */
  reporter: string;
  /** The reporter's session user id — shown as a hover title on the name. */
  reporterId: string;
  description: string;
  code: string;
  codeNote: string | null;
  /** chat only. */
  threadId: string | null;
  /** quiz only. */
  questionText: string | null;
  answerText: string | null;
  feedbackText: string | null;
  verdict: QuizVerdict | null;
  hadImages: boolean;
}

function FieldLabel({ children }: { children: ReactNode }) {
  return (
    <dt className="text-xs font-semibold tracking-wide text-foreground/60 uppercase">{children}</dt>
  );
}

export function ReportStatusBadge({ resolved }: { resolved: boolean }) {
  return (
    <Badge tone={resolved ? "green" : "orange"} caps>
      {resolved ? "resolved" : "open"}
    </Badge>
  );
}

/** The reported conversation's transcript, whose back link then leads to the inbox. */
const transcriptHref = (report: ReportDetail) =>
  report.kind === "chat" && report.threadId
    ? `/codes/${report.code}/c/${report.threadId}?from=reports`
    : null;

/** `label` names the report, for its menu. */
export function ReportRowActions({ report, label }: { report: ReportDetail; label: string }) {
  // `null` until the first click, so a page of reports does not render a page of closed
  // dialogs. After that it stays mounted: closing it hands the focus back to the row.
  const [open, setOpen] = useState<boolean | null>(null);
  const transcript = transcriptHref(report);

  const items: RowActionItem[] = [
    {
      kind: "button",
      label: "View details",
      onSelect: () => setOpen(true),
      icon: <EyeIcon />,
    },
  ];
  if (transcript) {
    items.unshift({
      kind: "link",
      label: "Open transcript",
      href: transcript,
      icon: <ExternalLinkIcon />,
    });
  }

  return (
    <>
      <RowActions label={`Actions for ${label}`} items={items} />
      {open === null ? null : (
        <ReportDetailDialog
          report={report}
          transcript={transcript}
          open={open}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}

function ReportDetailDialog({
  report,
  transcript,
  open,
  onClose,
}: {
  report: ReportDetail;
  transcript: string | null;
  open: boolean;
  onClose: () => void;
}) {
  return (
    <DialogShell
      open={open}
      onClose={onClose}
      size="fit"
      title={report.kind === "problem" ? "Technical problem" : "Report details"}
    >
      <div className={DIALOG_BODY}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-sm">
          <FieldLabel>{report.kind === "problem" ? "Lasted so far" : "Reaction"}</FieldLabel>
          <dd>
            <ReactionBadge report={report} />
          </dd>
          <FieldLabel>Status</FieldLabel>
          <dd>
            <ReportStatusBadge resolved={report.resolved} />
          </dd>
          <FieldLabel>Reported</FieldLabel>
          <dd>
            <LocalTime seconds={report.createdSeconds} />
          </dd>
          <FieldLabel>Student</FieldLabel>
          <dd title={report.reporterId}>{report.reporter}</dd>
          <FieldLabel>Code</FieldLabel>
          <dd>
            <Link href={`/codes/${report.code}`} className="underline">
              {report.codeNote || report.code}
            </Link>
          </dd>
        </dl>

        {report.description ? (
          <section className="mt-5">
            <FieldLabel>Description</FieldLabel>
            <p className="mt-1 text-sm whitespace-pre-wrap">{report.description}</p>
          </section>
        ) : null}

        {report.kind === "quiz-answer" ? (
          <section className="mt-5 space-y-4 border-t border-foreground/10 pt-4">
            {report.questionText != null ? (
              <div>
                <FieldLabel>Question</FieldLabel>
                {/* Server-authoritative, teacher-authored — sanitized markdown. */}
                <MarkdownRenderer content={report.questionText} className="mt-1 text-sm" />
              </div>
            ) : null}
            <div>
              <FieldLabel>
                Student answer
                {report.verdict ? ` — graded ${verdictLabel(report.verdict)}` : ""}
              </FieldLabel>
              {/* UNTRUSTED student text — plain, NEVER markdown. */}
              <p className="mt-1 text-sm whitespace-pre-wrap">{report.answerText || "—"}</p>
              {report.hadImages ? (
                <p className="mt-1 text-xs text-foreground/60 italic">
                  Answer included photos (not stored).
                </p>
              ) : null}
            </div>
            {report.feedbackText ? (
              <div>
                <FieldLabel>AI feedback</FieldLabel>
                <MarkdownRenderer content={report.feedbackText} className="mt-1 text-sm" />
              </div>
            ) : null}
          </section>
        ) : null}

        {transcript ? (
          <section className="mt-5 border-t border-foreground/10 pt-4">
            <Link href={transcript} className={buttonVariants({ variant: "outline", size: "sm" })}>
              Open transcript
            </Link>
          </section>
        ) : null}
      </div>
    </DialogShell>
  );
}
