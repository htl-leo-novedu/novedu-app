// Client-safe quiz types and the verdict→label mapping. PURE — no I/O, no YAML
// parser, no node:crypto (only the pure, client-safe `lib/image-ref` types) — so
// a client component (the quiz runner) can import the student-facing types and
// `verdictLabel` without pulling the YAML parser into the browser bundle. The
// richer, server-only types and the lenient parser live in `lib/quiz-yaml.ts`.

import type { ImageRef, ResolvedImage } from "@/lib/image-ref";

// The grader's internal verdict vocabulary. Kept terse for the structured-output
// schema; the student never sees these raw values (see `verdictLabel`).
export type QuizVerdict = "correct" | "partial" | "incorrect";

/** The student-facing wording for a verdict — `partial` reads as "partly correct". */
export function verdictLabel(verdict: QuizVerdict): string {
  switch (verdict) {
    case "correct":
      return "correct";
    case "partial":
      return "partly correct";
    case "incorrect":
      return "wrong";
  }
}

/** Ways a student can take in comprehension material (lib/quiz-comprehension.ts). */
export const COMPREHENSION_MODES = ["listen", "read", "both"] as const;
export type ComprehensionMode = (typeof COMPREHENSION_MODES)[number];

/** Whether any mode plays audio, so the question can have a recording. */
export function offersAudio({ modes }: { modes: readonly ComprehensionMode[] }): boolean {
  return modes.some((mode) => mode !== "read");
}

/** Whether any mode shows the text. Otherwise the transcript must not reach students. */
export function showsText({ modes }: { modes: readonly ComprehensionMode[] }): boolean {
  return modes.some((mode) => mode !== "listen");
}

/** One piece of the material; `speaker` only in a dialogue. */
export interface MaterialTurn {
  speaker?: string;
  text: string;
}

/**
 * A question's comprehension material as shipped to the browser. `transcript` is ABSENT
 * when listening is the only mode: the text must then stay on the server. Voices never
 * cross the wire.
 */
export interface ComprehensionPublic {
  /** The allowed modes; the first one is where students start. */
  modes: ComprehensionMode[];
  /** Language tag of the material, for the `lang` attribute. */
  language: string;
  transcript?: MaterialTurn[];
}

/** A single question as shipped to the browser — NEVER carries the `evaluation` prompt. */
export interface QuizQuestionPublic {
  id: string;
  /** Optional short label for progress display. */
  title?: string;
  /** MARKDOWN shown to the student. */
  question: string;
  /** Optional content image — carries no secret, so it crosses the wire unchanged. */
  image?: ImageRef;
  /** Material to listen to or read before the question is revealed. */
  comprehension?: ComprehensionPublic;
  /**
   * Whether the student may attach photos to the answer — the EFFECTIVE flag,
   * resolved server-side from the per-question override / quiz-level default
   * (`toPublicQuiz`). Carries no secret; the server actions re-derive it.
   */
  imageInput: boolean;
}

/** The student-facing projection of a quiz — everything the runner needs, nothing more. */
export interface QuizPublic {
  id: string;
  /** Optional welcome-screen title. */
  title?: string;
  /** Optional welcome-screen description (markdown). */
  description?: string;
  /** Present questions in a random order per attempt. */
  shuffle: boolean;
  /**
   * Questions per attempt — the EFFECTIVE `question_count`, resolved server-side to
   * the pool size when the quiz doesn't set one. May exceed the pool size (drill
   * mode — questions repeat). Drives the runner's sequence + progress label only;
   * grading stays per-question and stateless.
   */
  questionCount: number;
  questions: QuizQuestionPublic[];
}

/** A question with its `image` resolved to a usable URL for `<ContentImage>`. */
export interface ResolvedQuizQuestion extends Omit<QuizQuestionPublic, "image"> {
  image?: ResolvedImage;
}

/** A quiz whose questions carry resolved images — what the runner renders. */
export interface ResolvedQuiz extends Omit<QuizPublic, "questions"> {
  questions: ResolvedQuizQuestion[];
}
