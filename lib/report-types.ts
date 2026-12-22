// Client-safe vocabulary for student reports: on a conversation or AI answer (GH
// issue #24), and on a technical problem with Novedu itself (GH issue #297). PURE — no I/O, no server imports — so both the student-facing
// report button (a client component) and the server-side store/actions share
// ONE definition of the reaction scale, the report kinds, and the size/soft-cap
// limits. The richer, server-only report row + store live in `lib/report-*.ts`.

/**
 * The fixed four-level reaction scale a student picks when reporting. Order is
 * the display order (best → most urgent); `holysh` is the urgent tier, styled
 * distinctly in the teacher UI. Stored verbatim in `novedu_reports.reaction`.
 */
export const REPORT_REACTIONS = ["good", "omg", "bad", "holysh"] as const;

export type ReportReaction = (typeof REPORT_REACTIONS)[number];

/** Narrows an untrusted value (form input) to a known reaction. */
export function isReportReaction(value: unknown): value is ReportReaction {
  return (REPORT_REACTIONS as readonly unknown[]).includes(value);
}

/** The student-facing label for each reaction. */
export const REPORT_REACTION_LABELS: Record<ReportReaction, string> = {
  good: "Good",
  omg: "OMG",
  bad: "Bad",
  holysh: "Holy sh..",
};

/**
 * How long a technical problem has lasted so far, as the student picks it. Shorter
 * problems are deliberately not offered. Stored verbatim in `novedu_reports.duration`.
 */
export const PROBLEM_DURATIONS = ["30min", "1h", "6h", "1d", "longer"] as const;

export type ProblemDuration = (typeof PROBLEM_DURATIONS)[number];

/** Narrows an untrusted value (form input) to a known duration. */
export function isProblemDuration(value: unknown): value is ProblemDuration {
  return (PROBLEM_DURATIONS as readonly unknown[]).includes(value);
}

/** The label of each duration, for students and teachers. */
export const PROBLEM_DURATION_LABELS: Record<ProblemDuration, string> = {
  "30min": "30 minutes",
  "1h": "1 hour",
  "6h": "6 hours",
  "1d": "1 day",
  longer: "Longer",
};

/**
 * What a report targets: a chat conversation (any of the three chat surfaces), a
 * single graded quiz answer, or a technical problem with an activity. The
 * discriminator on `novedu_reports.kind`.
 */
export type ReportKind = "chat" | "quiz-answer" | "problem";

/** Upper bound on the optional free-text description (chars). */
export const REPORT_DESCRIPTION_MAX = 2000;

/**
 * Soft cap on reports per target — per (thread, user) / (code, user, question), and
 * for technical problems per (code, user) within 24 hours.
 */
export const MAX_REPORTS_PER_TARGET = 3;
