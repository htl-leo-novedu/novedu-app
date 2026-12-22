import { HOME_TIME_ZONE } from "@/lib/achievements/time";
import { resolveAppOrigin } from "@/lib/app-origin";
import { mailConfig, sendMail } from "@/lib/mail";
import { getReportRecipient, hasRecentReport } from "@/lib/report-store";
import {
  PROBLEM_DURATION_LABELS,
  type ProblemDuration,
  REPORT_REACTION_LABELS,
  type ReportKind,
  type ReportReaction,
} from "@/lib/report-types";
import { emitEvent, recordError } from "@/lib/telemetry";

// The mail that tells a code's teacher about a new report (docs/reports.md, "Mail to
// the teacher"). Best effort: the report is stored first, and nothing here throws.
//
// SERVER-ONLY, and no "use server": an endpoint here would let anyone send mails.

/** What the mail says about the report. Never the student's name or text. */
export type ReportMailInput = { code: string } & (
  | { kind: "chat" | "quiz-answer"; reaction: ReportReaction }
  | { kind: "problem"; duration: ProblemDuration }
);

/**
 * Whether the report about to be stored should send a mail: only if the code had no
 * report of the same sort in the hour before. Ask BEFORE the insert. Asked afterwards,
 * two simultaneous reports would each see the other and neither would send.
 */
export async function isReportMailDue(code: string, kind: ReportKind): Promise<boolean> {
  if (mailConfig().kind !== "on") return false;
  return !(await hasRecentReport(code, kind));
}

const time = new Intl.DateTimeFormat("en-GB", {
  timeZone: HOME_TIME_ZONE,
  dateStyle: "medium",
  timeStyle: "short",
});

/** Sends the mail. Runs in `after()`, so the student never waits for it. Never throws. */
export async function sendReportMail(input: ReportMailInput): Promise<void> {
  try {
    const recipient = await getReportRecipient(input.code);
    // Accounts without a real address carry one under the reserved `.invalid` domain.
    if (!recipient || /\.invalid$/i.test(recipient.email)) return;

    const problem = input.kind === "problem";
    const activity = recipient.note.replace(/\s+/g, " ").trim();
    const text = [
      problem
        ? "A student reported a technical problem with one of your activities."
        : "A student reported an AI answer in one of your activities.",
      "",
      ...(activity ? [`Activity: ${activity}`] : []),
      `Type: ${recipient.module}`,
      `Code: ${input.code}`,
      problem
        ? `Lasting for: ${PROBLEM_DURATION_LABELS[input.duration]}`
        : `Reaction: ${REPORT_REACTION_LABELS[input.reaction]}`,
      `Reported: ${time.format(new Date())}`,
      "",
      "Open the Reports page for the details:",
      `${await resolveAppOrigin()}/reports`,
      "",
      "There may be more reports: while they keep coming in for this activity, Novedu sends no further mail.",
    ].join("\n");

    await sendMail({
      to: recipient.email,
      subject: `Novedu: ${problem ? "technical problem" : "report"} in ${activity || input.code}`,
      text,
    });
    emitEvent("report.mail_sent", { kind: input.kind, code: input.code });
  } catch (error) {
    console.error("report-mail: sending failed", error instanceof Error ? error.name : "");
    recordError(error, { op: "report-mail", kind: input.kind, code: input.code });
  }
}
