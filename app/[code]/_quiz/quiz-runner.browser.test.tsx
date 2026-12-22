import type { ComponentProps } from "react";
import { beforeEach, expect, test, vi } from "vitest";
import { cleanup, render } from "vitest-browser-react";
import type { ResolvedQuiz } from "@/lib/quiz-types";
// The answer-field tests at the end measure layout, so the real stylesheet has
// to be loaded (docs/testing.md).
import "@/app/globals.css";

// The quiz runner's PHOTO-ANSWER surface (app/[code]/_quiz/quiz-runner.tsx):
// the Add-photo control is offered only on questions whose effective
// `imageInput` is true, picked files run through the shared client validation
// (lib/answer-images.ts), and Submit gates on text OR ≥1 photo — plus the core
// WALK loop (answer → verdict → Next → Finish → summary) and the sequence
// WIRING: the runner renders exactly what `buildQuestionSequence` returns and
// labels progress from its length — and the SKIP surface (a skipped question
// returns later with its draft; skips never reach the server). The sequence
// SEMANTICS (shuffle passes, question_count truncation/repeats) live in
// lib/quiz-sequence.unit.test.ts and the walk/skip rules in
// lib/quiz-attempt.unit.test.ts (used for real here) — the builder is stubbed
// (pass-through by default). The grading /
// discussion server actions are mocked; the in-page discussion chat (its own suite)
// is stubbed out. The server-side re-validation lives in
// lib/quiz-actions.unit.test.ts.

const submitAnswer = vi.hoisted(() => vi.fn());
const startDiscussion = vi.hoisted(() => vi.fn());
const saveQuizResult = vi.hoisted(() => vi.fn());
vi.mock("@/lib/quiz-actions", () => ({
  submitAnswer,
  startDiscussion,
  saveQuizResult,
}));
vi.mock("next/link", () => import("@/tests/mocks/next-link"));
const handInToMoodle = vi.hoisted(() => vi.fn());
vi.mock("@/lib/moodle-actions", () => ({ handInToMoodle }));

const buildQuestionSequence = vi.hoisted(() => vi.fn());
vi.mock("@/lib/quiz-sequence", () => ({ buildQuestionSequence }));

vi.mock("@/app/[code]/_quiz/quiz-discussion", () => ({
  openingMessages: () => [],
  QuizDiscussion: () => <div data-testid="quiz-discussion">chat</div>,
}));

// The verdict card mounts the shared ReportButton, which statically imports the
// report server actions; mock them so the browser bundle doesn't pull next/cache.
vi.mock("@/lib/report-actions", () => ({
  submitChatReport: vi.fn(),
  submitQuizReport: vi.fn(),
  submitProblemReport: vi.fn(),
}));

const loadQuizAudio = vi.hoisted(() => vi.fn());
vi.mock("@/lib/quiz-audio-actions", () => ({ loadQuizAudio }));

import { QuizRunner as RealQuizRunner } from "@/app/[code]/_quiz/quiz-runner";

const THREAD = { threadId: "thread-1", threadToken: "token-1" };
const QuizRunner = (props: Omit<ComponentProps<typeof RealQuizRunner>, "thread">) => (
  <RealQuizRunner thread={THREAD} {...props} />
);

const CODE = "a1b2c3d4e5";

// Drives the HIDDEN file input directly (the test runs inside the browser):
// a real DataTransfer + a bubbling `change` event reaches React's delegated
// onChange, exactly like a native pick — no visibility check to fight.
function attachFiles(input: HTMLInputElement, ...files: File[]) {
  const transfer = new DataTransfer();
  for (const file of files) transfer.items.add(file);
  input.files = transfer.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

function quizWith(imageInput: boolean): ResolvedQuiz {
  return {
    id: "q",
    shuffle: false,
    questionCount: 1,
    questions: [{ id: "q1", question: "What is **2 + 2**?", imageInput }],
  };
}

/** A plain n-question quiz for the walk tests (no photos). */
function quizOf(n: number): ResolvedQuiz {
  const questions = Array.from({ length: n }, (_, i) => ({
    id: `q${i + 1}`,
    question: `QUESTION-${i + 1}`,
    imageInput: false,
  }));
  return { id: "q", shuffle: false, questionCount: n, questions };
}

beforeEach(() => {
  submitAnswer.mockResolvedValue({ ok: true, result: "correct", feedback: "Well done." });
  // Pass-through by default: the runner walks the pool in order. Individual tests
  // override the return value to assert the wiring.
  buildQuestionSequence.mockImplementation((pool: unknown[]) => [...pool]);
});

test("offers the technical problem button on a question", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizWith(false)} />);
  await expect.element(screen.getByRole("button", { name: "Technical problem" })).toBeVisible();
});

test("offers Add photo only on imageInput questions", async () => {
  const withPhotos = await render(<QuizRunner code={CODE} quiz={quizWith(true)} />);
  await expect.element(withPhotos.getByRole("button", { name: "Add photo" })).toBeVisible();
  await cleanup();

  const withoutPhotos = await render(<QuizRunner code={CODE} quiz={quizWith(false)} />);
  await expect.element(withoutPhotos.getByRole("button", { name: "Submit answer" })).toBeVisible();
  expect(withoutPhotos.getByRole("button", { name: "Add photo" }).query()).toBeNull();
});

test("Submit gates on text OR at least one photo", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizWith(true)} />);
  const submit = screen.getByRole("button", { name: "Submit answer" });
  await expect.element(submit).toBeDisabled();

  await screen.getByRole("textbox").fill("4");
  await expect.element(submit).toBeEnabled();

  await screen.getByRole("textbox").fill("   ");
  await expect.element(submit).toBeDisabled();
});

test("a blocked answer shows the block notice under the field, not an error, and clears on resend", async () => {
  submitAnswer.mockResolvedValueOnce({
    ok: false,
    message: "Blockiert.\n\nBlocked.",
    blocked: true,
  });
  const screen = await render(<QuizRunner code={CODE} quiz={quizWith(false)} />);
  await screen.getByRole("textbox").fill("bad");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  const notice = screen.getByRole("status");
  await expect.element(notice).toMatchTextContent("Blockiert.");
  await expect.element(notice).toMatchTextContent("Blocked.");
  expect(screen.getByRole("alert").query()).toBeNull();
  await expect.element(screen.getByRole("textbox")).toBeEnabled();

  await screen.getByRole("textbox").fill("4");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await expect.element(screen.getByText("Well done.")).toBeVisible();
  expect(screen.getByTestId("block-notice").query()).toBeNull();
});

/**
 * A REAL image, built here rather than faked: photos go through
 * `normalizeStudentImage`, which decodes every pick — a File of arbitrary bytes
 * with an image MIME type is exactly what the normalizer is meant to reject.
 */
async function realPng(name: string): Promise<File> {
  const canvas = document.createElement("canvas");
  canvas.width = 24;
  canvas.height = 24;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.fillStyle = "#3366cc";
  ctx.fillRect(0, 0, 24, 24);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("toBlob failed");
  return new File([blob], name, { type: "image/png" });
}

test("an image-only answer submits the photo as a data URL", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizWith(true)} />);
  // The runner renders a "Preparing quiz…" placeholder until its mount effect
  // applies the question order — wait for the real card before grabbing the input.
  await expect.element(screen.getByRole("button", { name: "Add photo" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input not rendered");

  attachFiles(input, await realPng("sketch.png"));

  // The accepted photo renders as a removable thumbnail and enables Submit.
  await expect.element(screen.getByAltText("sketch.png")).toBeVisible();
  const submit = screen.getByRole("button", { name: "Submit answer" });
  await expect.element(submit).toBeEnabled();

  await submit.click();
  await expect.element(screen.getByText("Well done.")).toBeVisible();
  expect(submitAnswer).toHaveBeenCalledExactlyOnceWith({
    code: CODE,
    questionId: "q1",
    answer: "",
    images: [expect.stringMatching(/^data:image\/png;base64,/)],
  });

  // The answered card keeps showing the photo.
  await expect.element(screen.getByAltText("sketch.png")).toBeVisible();
});

test("removing the only photo disables Submit again", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizWith(true)} />);
  // The runner renders a "Preparing quiz…" placeholder until its mount effect
  // applies the question order — wait for the real card before grabbing the input.
  await expect.element(screen.getByRole("button", { name: "Add photo" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input not rendered");

  attachFiles(input, await realPng("sketch.png"));
  await expect.element(screen.getByRole("button", { name: "Submit answer" })).toBeEnabled();

  await screen.getByRole("button", { name: "Remove photo sketch.png" }).click();
  expect(screen.getByAltText("sketch.png").query()).toBeNull();
  await expect.element(screen.getByRole("button", { name: "Submit answer" })).toBeDisabled();
});

test("a rejected file shows a dismissible notice and does not enable Submit", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizWith(true)} />);
  // The runner renders a "Preparing quiz…" placeholder until its mount effect
  // applies the question order — wait for the real card before grabbing the input.
  await expect.element(screen.getByRole("button", { name: "Add photo" })).toBeVisible();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]');
  if (!input) throw new Error("file input not rendered");

  attachFiles(input, new File(["not an image"], "notes.txt", { type: "text/plain" }));

  const notice = screen.getByRole("alert");
  await expect.element(notice).toBeVisible();
  // The message names what the bytes turned out to be, not merely that
  // something failed — that specificity is the point of the sniffing step.
  await expect.element(notice).toMatchTextContent("notes.txt: This file could not be opened");
  await expect.element(screen.getByRole("button", { name: "Submit answer" })).toBeDisabled();

  await screen.getByRole("button", { name: "Dismiss" }).click();
  expect(screen.getByRole("alert").query()).toBeNull();
});

// --- sequence wiring + the core walk loop ------------------------------------------

test("renders exactly the sequence buildQuestionSequence returns, progress from its length", async () => {
  const quiz = quizOf(2);
  quiz.questionCount = 3; // drill mode: 3 asked from a pool of 2
  const [q1, q2] = quiz.questions;
  buildQuestionSequence.mockReturnValue([q2, q1, q2]);

  const screen = await render(<QuizRunner code={CODE} quiz={quiz} />);
  // The runner hands the POOL + its shuffle/count knobs to the builder…
  await expect.element(screen.getByText("Question 1 of 3")).toBeVisible();
  expect(buildQuestionSequence).toHaveBeenCalledExactlyOnceWith(quiz.questions, {
    shuffle: false,
    count: 3,
  });
  // …and shows the builder's first pick (q2), not the authored first question.
  await expect.element(screen.getByText("QUESTION-2")).toBeVisible();
});

test("walks the quiz: verdict labels, Next advances, Finish ends in the summary", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(3)} />);

  // Q1: correct.
  await expect.element(screen.getByText("Question 1 of 3")).toBeVisible();
  submitAnswer.mockResolvedValueOnce({ ok: true, result: "correct", feedback: "FB-1" });
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await expect.element(screen.getByRole("heading", { name: "correct" })).toBeVisible();
  await expect.element(screen.getByText("FB-1")).toBeVisible();

  // Next advances to Q2 with a cleared answer box.
  await screen.getByRole("button", { name: "Next question" }).click();
  await expect.element(screen.getByText("Question 2 of 3")).toBeVisible();
  await expect.element(screen.getByText("QUESTION-2")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toHaveValue("");

  // Q2: partly correct.
  submitAnswer.mockResolvedValueOnce({ ok: true, result: "partial", feedback: "FB-2" });
  await screen.getByRole("textbox").fill("a2");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await expect.element(screen.getByRole("heading", { name: "partly correct" })).toBeVisible();
  await screen.getByRole("button", { name: "Next question" }).click();

  // Q3 (last): wrong; the advance button reads "Finish" and ends in the summary.
  await expect.element(screen.getByText("Question 3 of 3")).toBeVisible();
  submitAnswer.mockResolvedValueOnce({ ok: true, result: "incorrect", feedback: "FB-3" });
  await screen.getByRole("textbox").fill("a3");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await expect.element(screen.getByRole("heading", { name: "wrong" })).toBeVisible();
  await screen.getByRole("button", { name: "Finish" }).click();

  await expect.element(screen.getByRole("heading", { name: "Quiz summary" })).toBeVisible();
  await expect.element(screen.getByText("You answered 3 of 3 questions.")).toBeVisible();
});

test("Finish now ends the quiz early with the partial tally", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(3)} />);

  submitAnswer.mockResolvedValueOnce({ ok: true, result: "correct", feedback: "FB-1" });
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await expect.element(screen.getByRole("heading", { name: "correct" })).toBeVisible();

  await screen.getByRole("button", { name: "Finish now" }).click();
  await expect.element(screen.getByRole("heading", { name: "Quiz summary" })).toBeVisible();
  await expect.element(screen.getByText("You answered 1 of 3 questions.")).toBeVisible();

  // The save step carries the attempt's counts — unreached slots as unanswered —
  // under one uuid minted when the attempt started (SaveResult's own behaviour is
  // in app/[code]/_quiz/save-result.browser.test.tsx).
  saveQuizResult.mockResolvedValue({ ok: true, saved: true });
  await screen.getByRole("button", { name: "This time" }).click();
  await expect.element(screen.getByText(/Saved to your personal statistics/)).toBeVisible();
  expect(saveQuizResult).toHaveBeenCalledExactlyOnceWith({
    code: CODE,
    attemptId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    counts: { correct: 1, partial: 0, incorrect: 0, unanswered: 2 },
    total: 3,
    mode: "this-time",
  });
});

test("an attempt finished with nothing answered offers no save", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(3)} autoSave />);
  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await screen.getByRole("button", { name: "Finish" }).click();
  await expect.element(screen.getByText("You answered 0 of 3 questions.")).toBeVisible();
  expect(screen.getByRole("button", { name: "This time" }).query()).toBeNull();
  expect(saveQuizResult).not.toHaveBeenCalled();
});

test("with the setting on, Finish saves automatically", async () => {
  saveQuizResult.mockResolvedValue({ ok: true, saved: true });
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(1)} autoSave />);
  submitAnswer.mockResolvedValueOnce({ ok: true, result: "correct", feedback: "FB-1" });
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Finish" }).click();
  await expect.element(screen.getByText(/Saved to your personal statistics/)).toBeVisible();
  expect(saveQuizResult).toHaveBeenCalledWith(
    expect.objectContaining({ mode: "automatic", total: 1 }),
  );
});

// --- skipping ---------------------------------------------------------------------

test("Skip moves the question to the back of the line; it returns after the rest", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(3)} />);

  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await screen.getByRole("button", { name: "Skip for now" }).click();

  // Q2 is next; skipping neither advances the progress number nor grades anything.
  await expect.element(screen.getByText("QUESTION-2")).toBeVisible();
  await expect.element(screen.getByText("Question 1 of 3 · 1 skipped for later")).toBeVisible();
  expect(submitAnswer).not.toHaveBeenCalled();

  await screen.getByRole("textbox").fill("a2");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();

  await expect.element(screen.getByText("QUESTION-3")).toBeVisible();
  await screen.getByRole("textbox").fill("a3");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();

  // The skipped question comes back last, marked, and can no longer be skipped.
  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await expect.element(screen.getByText("Question 3 of 3 · skipped earlier")).toBeVisible();
  expect(screen.getByRole("button", { name: "Skip for now" }).query()).toBeNull();

  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Finish" }).click();
  await expect.element(screen.getByText("You answered 3 of 3 questions.")).toBeVisible();
  expect(submitAnswer).toHaveBeenLastCalledWith(expect.objectContaining({ questionId: "q1" }));
});

test("a skipped question's draft answer is restored when it returns", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(2)} />);

  await screen.getByRole("textbox").fill("half an idea");
  await screen.getByRole("button", { name: "Skip for now" }).click();
  await expect.element(screen.getByText("QUESTION-2")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toHaveValue("");

  await screen.getByRole("textbox").fill("a2");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();

  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toHaveValue("half an idea");
});

test("the last remaining question offers no Skip", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(1)} />);
  await expect.element(screen.getByRole("button", { name: "Submit answer" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Skip for now" }).query()).toBeNull();
});

test("finishing with skipped questions left reports them in the summary", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(3)} />);

  await screen.getByRole("button", { name: "Skip for now" }).click();
  await expect.element(screen.getByText("QUESTION-2")).toBeVisible();
  await screen.getByRole("button", { name: "Skip for now" }).click();
  await expect.element(screen.getByText("QUESTION-3")).toBeVisible();
  await screen.getByRole("textbox").fill("a3");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Finish now" }).click();

  await expect
    .element(
      screen.getByText("You answered 1 of 3 questions. 2 skipped questions were not answered."),
    )
    .toBeVisible();
});

test("Moodle: without the prop nothing is sent and no hand-in box appears", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(1)} />);
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Finish" }).click();
  await expect.element(screen.getByRole("heading", { name: "Quiz summary" })).toBeVisible();
  expect(submitAnswer.mock.calls[0]?.[0]).not.toHaveProperty("attemptId");
  expect(submitAnswer.mock.calls[0]?.[0]).not.toHaveProperty("slot");
  expect(screen.getByTestId("moodle-hand-in").query()).toBeNull();
});

test("Moodle: with the prop it sends attempt id and slot, keeps receipts and hands them in", async () => {
  const receipt = (slot: number) => ({
    slot,
    questionId: `q${slot + 1}`,
    verdict: "correct",
    mac: "m",
  });
  submitAnswer
    .mockResolvedValueOnce({ ok: true, result: "correct", feedback: "F", receipt: receipt(0) })
    .mockResolvedValueOnce({ ok: true, result: "correct", feedback: "F", receipt: receipt(1) });
  handInToMoodle.mockResolvedValue({
    ok: true,
    handedInAt: new Date().toISOString(),
    percent: 100,
  });
  const screen = await render(
    <QuizRunner code={CODE} quiz={quizOf(2)} moodle={{ handedInAt: null }} />,
  );
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();
  await screen.getByRole("textbox").fill("a2");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Finish" }).click();

  const first = submitAnswer.mock.calls[0]?.[0];
  expect(first.slot).toBe(0);
  expect(first.attemptId).toMatch(/^[0-9a-f-]{36}$/);
  expect(submitAnswer.mock.calls[1]?.[0]).toMatchObject({ slot: 1, attemptId: first.attemptId });

  await screen.getByRole("button", { name: "Hand in" }).click();
  expect(handInToMoodle).toHaveBeenCalledWith({
    code: CODE,
    attemptId: first.attemptId,
    receipts: [receipt(0), receipt(1)],
  });
  await expect.element(screen.getByText(/Handed in to Moodle on/)).toBeVisible();
});

test("Moodle: an attempt with nothing answered shows no hand-in box", async () => {
  const screen = await render(
    <QuizRunner code={CODE} quiz={quizOf(3)} moodle={{ handedInAt: null }} />,
  );
  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await screen.getByRole("button", { name: "Finish" }).click();
  await expect.element(screen.getByRole("heading", { name: "Quiz summary" })).toBeVisible();
  expect(screen.getByTestId("moodle-hand-in").query()).toBeNull();
});

test("Moodle: the box promises only what the receipts hold", async () => {
  submitAnswer
    .mockResolvedValueOnce({
      ok: true,
      result: "correct",
      feedback: "F",
      receipt: { slot: 0, questionId: "q1", verdict: "correct", mac: "m" },
    })
    .mockResolvedValueOnce({ ok: true, result: "correct", feedback: "F" });
  const screen = await render(
    <QuizRunner code={CODE} quiz={quizOf(2)} moodle={{ handedInAt: null }} />,
  );
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();
  await screen.getByRole("textbox").fill("a2");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Finish" }).click();
  await expect
    .element(screen.getByText("Moodle receives: 2 questions — 1 correct, 1 not answered (50 %)."))
    .toBeVisible();
});

// --- the answer field grows with its content ---------------------------------------

function answerField(): HTMLTextAreaElement {
  const field = document.querySelector<HTMLTextAreaElement>("#quiz-answer");
  if (!field) throw new Error("answer field not rendered");
  return field;
}

const lines = (n: number) => Array.from({ length: n }, (_, i) => `line ${i + 1}`).join("\n");

test("the answer field grows with a longer answer instead of scrolling", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(1)} />);
  await expect.element(screen.getByRole("textbox")).toBeVisible();
  const emptyHeight = answerField().getBoundingClientRect().height;

  await screen.getByRole("textbox").fill(lines(12));

  const field = answerField();
  expect(field.getBoundingClientRect().height).toBeGreaterThan(emptyHeight);
  expect(field.scrollHeight).toBeLessThanOrEqual(field.clientHeight);
});

test("the answer field stops growing at 40% of the viewport and scrolls from there", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={quizOf(1)} />);
  await screen.getByRole("textbox").fill(lines(200));

  const field = answerField();
  const cap = window.innerHeight * 0.4;
  expect(Math.abs(field.getBoundingClientRect().height - cap)).toBeLessThan(2);
  expect(field.scrollHeight).toBeGreaterThan(field.clientHeight);
});

// --- comprehension questions (the material itself: app/_quiz/question-presentation) ---

/** Two questions; the first has material and, when asked, takes photos. */
function comprehensionQuiz(imageInput = false): ResolvedQuiz {
  const quiz = quizOf(2);
  quiz.questions[0] = {
    id: "q1",
    question: "QUESTION-1",
    imageInput,
    comprehension: {
      modes: ["listen", "read"],
      language: "de-DE",
      transcript: [{ text: "MATERIAL" }],
    },
  };
  return quiz;
}

test("comprehension: the answer box comes with the question, Skip and Finish are there before", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={comprehensionQuiz()} />);
  await expect.element(screen.getByRole("button", { name: "Show question" })).toBeVisible();
  expect(screen.getByText("QUESTION-1").query()).toBeNull();
  expect(screen.getByRole("textbox").query()).toBeNull();
  expect(screen.getByRole("button", { name: "Submit answer" }).query()).toBeNull();
  await expect.element(screen.getByRole("button", { name: "Skip for now" })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Finish" })).toBeVisible();

  await screen.getByRole("button", { name: "Show question" }).click();
  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toBeVisible();
});

test("comprehension: mode changes and a skip keep the answer, the photos and the reveal", async () => {
  const screen = await render(<QuizRunner code={CODE} quiz={comprehensionQuiz(true)} />);
  await screen.getByRole("button", { name: "Show question" }).click();
  await screen.getByRole("textbox").fill("half an idea");
  attachFiles(
    document.querySelector("input[type=file]") as HTMLInputElement,
    await realPng("a.png"),
  );
  await expect.element(screen.getByAltText("a.png")).toBeVisible();

  await screen.getByText("Read", { exact: true }).click();
  await expect.element(screen.getByText("MATERIAL")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toHaveValue("half an idea");
  await expect.element(screen.getByAltText("a.png")).toBeVisible();

  await screen.getByRole("button", { name: "Skip for now" }).click();
  await screen.getByRole("textbox").fill("a2");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();
  await expect.element(screen.getByText("QUESTION-1")).toBeVisible();
  await expect.element(screen.getByRole("textbox")).toHaveValue("half an idea");
  await expect.element(screen.getByAltText("a.png")).toBeVisible();
});

test("comprehension: a drill repeat starts hidden, empty and downloads again", async () => {
  const quiz = comprehensionQuiz();
  const [q1] = quiz.questions;
  buildQuestionSequence.mockReturnValue([q1, q1]);
  loadQuizAudio.mockResolvedValue({ status: "missing" });
  const screen = await render(<QuizRunner code={CODE} quiz={quiz} />);
  await screen.getByRole("button", { name: "Play" }).click();
  await expect.element(screen.getByText(/Audio is not available yet/)).toBeVisible();
  await screen.getByRole("button", { name: "Show question" }).click();
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await screen.getByRole("button", { name: "Next question" }).click();

  await expect.element(screen.getByText("Question 2 of 2")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Show question" })).toBeVisible();
  expect(screen.getByText("QUESTION-1").query()).toBeNull();
  await screen.getByRole("button", { name: "Play" }).click();
  expect(loadQuizAudio.mock.calls).toEqual([
    [{ code: CODE, ...THREAD, questionId: "q1" }],
    [{ code: CODE, ...THREAD, questionId: "q1" }],
  ]);
  await screen.getByRole("button", { name: "Show question" }).click();
  await expect.element(screen.getByRole("textbox")).toHaveValue("");
});

test("comprehension: a slow download does not lead to a second submission", async () => {
  loadQuizAudio.mockReturnValue(new Promise(() => {}));
  const grade = Promise.withResolvers<unknown>();
  submitAnswer.mockReturnValueOnce(grade.promise);
  const screen = await render(<QuizRunner code={CODE} quiz={comprehensionQuiz()} />);
  await screen.getByRole("button", { name: "Play" }).click();
  await screen.getByRole("button", { name: "Show question" }).click();
  await screen.getByRole("textbox").fill("a1");
  await screen.getByRole("button", { name: "Submit answer" }).click();
  await expect.element(screen.getByRole("button", { name: "Checking…" })).toBeDisabled();
  grade.resolve({ ok: true, result: "correct", feedback: "FB-1" });
  await expect.element(screen.getByText("FB-1")).toBeVisible();
  // The material stays at hand after the verdict.
  await expect.element(screen.getByText(/synthetic/)).toBeVisible();
  expect(submitAnswer).toHaveBeenCalledTimes(1);
});
