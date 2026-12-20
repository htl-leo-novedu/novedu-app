import { beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";
import type { ResolvedQuiz, ResolvedQuizQuestion } from "@/lib/quiz-types";
import { FAKE_RECORDING_BASE64 } from "@/lib/speech/fake-recording";
import "@/app/globals.css";

// The teacher's preview in a real browser with the server actions mocked: the question
// list with its audio states, generating one or all recordings, and the shared deletion.
// The question itself is tested in app/_quiz/question-presentation.browser.test.tsx.

const actions = vi.hoisted(() => ({
  loadPreviewAudio: vi.fn(),
  generatePreviewAudio: vi.fn(),
  deletePreviewAudio: vi.fn(),
}));
vi.mock("@/lib/quiz-preview-actions", () => actions);

import { type PreviewAudio, QuizPreview } from "./quiz-preview";

const URL = "https://example.com/quiz.yaml";
const mp3 = Uint8Array.from(atob(FAKE_RECORDING_BASE64), (char) => char.charCodeAt(0));

const listening = (id: string): ResolvedQuizQuestion => ({
  id,
  question: `Question ${id}?`,
  imageInput: false,
  comprehension: { modes: ["listen"], language: "de-DE" },
});
const quiz: ResolvedQuiz = {
  id: "quiz",
  title: "Cinema",
  shuffle: true,
  questionCount: 1,
  questions: [
    { id: "plain", question: "Question plain?", imageInput: true },
    {
      id: "text",
      question: "Question text?",
      imageInput: false,
      comprehension: { modes: ["read"], language: "de-DE", transcript: [{ text: "Es war…" }] },
    },
    listening("one"),
    listening("ch1/two"),
    listening("ch1/three"),
  ],
};
// The last two speak the same dialogue.
const AUDIO: PreviewAudio[] = [
  { question: "one", recording: 0, ready: false },
  { question: "ch1/two", recording: 1, ready: false },
  { question: "ch1/three", recording: 1, ready: false },
];

const show = (props: Partial<Parameters<typeof QuizPreview>[0]> = {}) =>
  render(
    <QuizPreview
      url={URL}
      quiz={quiz}
      missingImages={[]}
      audio={AUDIO}
      audioProblem={null}
      canGenerate
      {...props}
    />,
  );
type Screen = Awaited<ReturnType<typeof show>>;
const entry = (screen: Screen, id: string) =>
  screen
    .getByRole("list", { name: "Questions" })
    .getByRole("button", { name: new RegExp(`Question ${id}\\?`) });
const generated = () => actions.generatePreviewAudio.mock.calls.map(([input]) => input.questionId);

beforeEach(() => {
  actions.loadPreviewAudio.mockResolvedValue({ status: "ready", audio: mp3 });
  actions.generatePreviewAudio.mockResolvedValue({ ok: true });
  actions.deletePreviewAudio.mockResolvedValue({ ok: true });
});

test("lists every question in the file's order with its material", async () => {
  const screen = await show({ missingImages: ["plain"] });
  const list = screen.getByRole("list", { name: "Questions" });
  await expect.element(list).toBeVisible();
  expect(
    list
      .getByRole("button")
      .elements()
      .map((button) => button.textContent),
  ).toEqual([
    "plainQuestion plain?Image missing",
    "textQuestion text?Text",
    "oneQuestion one?Audio missing",
    "ch1/twoQuestion ch1/two?Audio missing",
    "ch1/threeQuestion ch1/three?Audio missing",
  ]);
  expect(actions.loadPreviewAudio).not.toHaveBeenCalled();
});

test("a selected question behaves as in the quiz but ends before an answer", async () => {
  const screen = await show();
  await entry(screen, "text").click();
  await expect.element(screen.getByText("Es war…")).toBeVisible();
  const shown = screen.getByRole("region", { name: "Question" });
  expect(shown.query()).toBeNull();
  await screen.getByRole("button", { name: "Show question" }).click();
  await expect.element(shown).toBeVisible();
  expect(screen.getByRole("textbox").query()).toBeNull();
  expect(screen.getByRole("button", { name: /submit|photo/i }).query()).toBeNull();

  // Another question starts hidden again.
  await entry(screen, "one").click();
  await expect.element(screen.getByRole("button", { name: "Show question" })).toBeVisible();
});

test("Generate all audio makes each missing recording once and goes on after a failure", async () => {
  actions.generatePreviewAudio.mockImplementation(async ({ questionId }) =>
    questionId === "one" ? { ok: false, message: "Speech is busy." } : { ok: true },
  );
  const screen = await show();
  await screen.getByRole("button", { name: "Generate all audio" }).click();
  await expect
    .element(screen.getByRole("status"))
    .toMatchTextContent("Audio for 1 of 3 questions could not be generated.");
  expect(generated()).toEqual(["one", "ch1/two"]);
  expect(actions.generatePreviewAudio).toHaveBeenCalledWith({ url: URL, questionId: "one" });
  await expect.element(entry(screen, "one")).toMatchTextContent("Audio missingSpeech is busy.");
  await expect.element(entry(screen, "ch1/three")).toMatchTextContent("Audio ready");

  // The second run fills only the gap.
  actions.generatePreviewAudio.mockReset().mockResolvedValue({ ok: true });
  await screen.getByRole("button", { name: "Generate all audio" }).click();
  await expect.element(screen.getByRole("status")).toMatchTextContent("Audio is ready.");
  expect(generated()).toEqual(["one"]);
  expect(screen.getByRole("button", { name: "Generate all audio" }).query()).toBeNull();
  expect(screen.getByText("Speech is busy.").query()).toBeNull();
});

test("shows the progress and blocks a second run meanwhile", async () => {
  const { promise, resolve } = Promise.withResolvers<{ ok: true }>();
  actions.generatePreviewAudio.mockReturnValueOnce(promise);
  const screen = await show();
  await screen.getByRole("button", { name: "Generate all audio" }).click();
  await expect.element(screen.getByRole("status")).toMatchTextContent("Question 1 of 3");
  await expect.element(screen.getByRole("button", { name: "Generating audio…" })).toBeDisabled();
  resolve({ ok: true });
  await expect.element(screen.getByRole("status")).toMatchTextContent("Audio is ready.");
});

test("a lost connection counts as a failure", async () => {
  actions.generatePreviewAudio.mockRejectedValue(new Error("Failed to fetch"));
  const screen = await show({ audio: AUDIO.slice(0, 1) });
  await screen.getByRole("button", { name: "Generate all audio" }).click();
  await expect
    .element(screen.getByRole("status"))
    .toMatchTextContent("Audio for 1 of 1 question could not be generated.");
  await expect.element(entry(screen, "one")).toMatchTextContent("could not be reached");
});

test("one question can be generated and then plays the new recording", async () => {
  const screen = await show();
  await entry(screen, "ch1/two").click();
  await screen.getByRole("button", { name: "Generate audio", exact: true }).click();
  await expect
    .element(screen.getByRole("button", { name: "Delete generated audio" }))
    .toBeVisible();
  expect(generated()).toEqual(["ch1/two"]);
  await expect.element(entry(screen, "one")).toMatchTextContent("Audio missing");

  await screen.getByRole("button", { name: "Play" }).click();
  await vi.waitFor(() => expect(document.querySelector("audio")).not.toBeNull());
  expect(actions.loadPreviewAudio).toHaveBeenCalledWith({ url: URL, questionId: "ch1/two" });
});

test("a recording someone else deleted turns missing on Play", async () => {
  actions.loadPreviewAudio.mockResolvedValue({ status: "missing" });
  const screen = await show({ audio: AUDIO.map((audio) => ({ ...audio, ready: true })) });
  await entry(screen, "one").click();
  await screen.getByRole("button", { name: "Play" }).click();
  await expect
    .element(screen.getByRole("button", { name: "Generate audio", exact: true }))
    .toBeVisible();
  await expect.element(entry(screen, "ch1/two")).toMatchTextContent("Audio ready");
});

test("deleting warns about other quizzes, can be cancelled, and reports a failure", async () => {
  actions.deletePreviewAudio.mockResolvedValueOnce({ ok: false, message: "Please try again." });
  const screen = await show({ audio: AUDIO.map((audio) => ({ ...audio, ready: true })) });
  await entry(screen, "ch1/two").click();
  const open = screen.getByRole("button", { name: "Delete generated audio" });
  const dialog = screen.getByRole("dialog");

  await open.click();
  await expect.element(dialog).toMatchTextContent("quizzes of your colleagues");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  expect(actions.deletePreviewAudio).not.toHaveBeenCalled();

  await open.click();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.element(dialog.getByText("Please try again.")).toBeVisible();
  await dialog.getByRole("button", { name: "Delete", exact: true }).click();
  // Both questions that share it have lost it.
  await expect.element(entry(screen, "ch1/two")).toMatchTextContent("Audio missing");
  await expect.element(entry(screen, "ch1/three")).toMatchTextContent("Audio missing");
  await expect.element(entry(screen, "one")).toMatchTextContent("Audio ready");
});

test("without generation only playing and deleting are left", async () => {
  const screen = await show({
    canGenerate: false,
    audio: AUDIO.map((audio) => ({ ...audio, ready: audio.question === "one" })),
  });
  await entry(screen, "ch1/two").click();
  expect(screen.getByRole("button", { name: /Generate/ }).query()).toBeNull();
  await entry(screen, "one").click();
  await expect
    .element(screen.getByRole("button", { name: "Delete generated audio" }))
    .toBeVisible();
});

test("a storage problem is said once and leaves the questions usable", async () => {
  const screen = await show({ audio: [], audioProblem: "No storage.", canGenerate: false });
  await expect.element(screen.getByText("No storage.")).toBeVisible();
  await entry(screen, "one").click();
  await expect.element(screen.getByRole("button", { name: "Show question" })).toBeVisible();
});
