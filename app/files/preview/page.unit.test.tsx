import { beforeEach, expect, it, vi } from "vitest";

// `/files/preview` on the server: the gate and the URL check come before any fetch, and
// opening the page only looks recordings up. What the browser gets is asserted on the
// props; their rendering is in quiz-preview.browser.test.tsx.

const isEffectiveTeacher = vi.hoisted(() => vi.fn());
const loadQuiz = vi.hoisted(() => vi.fn());
const resolvePublicQuiz = vi.hoisted(() => vi.fn());
const audioQuestions = vi.hoisted(() => vi.fn());
const QuizPreview = vi.hoisted(() => vi.fn((_props: object) => null));
vi.mock("@/lib/student-mode", () => ({ isEffectiveTeacher }));
vi.mock("@/lib/quiz-fetch", () => ({ loadQuiz }));
vi.mock("@/lib/quiz-public", () => ({ resolvePublicQuiz }));
vi.mock("@/lib/speech/quiz-audio", () => ({ audioQuestions }));
vi.mock("./quiz-preview", () => ({ QuizPreview }));
vi.mock("next/link", () => import("@/tests/mocks/next-link"));

import { renderToStaticMarkup } from "react-dom/server";
import PreviewQuizPage from "./page";

const URL = "https://example.com/quiz.yaml";
const quiz = { questions: [] };
const publicQuiz = { id: "q", questions: [] };

const render = async (url?: string) =>
  renderToStaticMarkup(
    await PreviewQuizPage({ searchParams: Promise.resolve(url ? { url } : {}) }),
  );

beforeEach(() => {
  vi.stubEnv("NOVEDU_TTS_MODEL", "MAI-Voice-2.1");
  isEffectiveTeacher.mockResolvedValue(true);
  loadQuiz.mockResolvedValue({ ok: true, quiz });
  resolvePublicQuiz.mockResolvedValue({ quiz: publicQuiz, missingImages: ["picture"] });
  audioQuestions.mockResolvedValue({
    ok: true,
    questions: [
      { question: "a", status: "cached", key: "file-1" },
      { question: "b", status: "missing", key: "file-2" },
      { question: "c", status: "cached", key: "file-1" },
    ],
  });
});

it("refuses everyone but an effective teacher, without fetching the URL", async () => {
  isEffectiveTeacher.mockResolvedValue(false);
  expect(await render(URL)).toContain("Access denied");
  expect(loadQuiz).not.toHaveBeenCalled();
});

it("is only the form without a URL", async () => {
  const html = await render();
  expect(html).toContain("Quiz YAML URL");
  expect(loadQuiz).not.toHaveBeenCalled();
});

it("explains a URL that is none, keeping what was typed", async () => {
  const html = await render("file:///etc/passwd");
  expect(html).toContain("http(s)");
  expect(html).toContain('value="file:///etc/passwd"');
  expect(loadQuiz).not.toHaveBeenCalled();
});

it("explains why a quiz does not load", async () => {
  loadQuiz.mockResolvedValue({ ok: false, message: "Broken quiz." });
  expect(await render(URL)).toContain("Broken quiz.");
  expect(QuizPreview).not.toHaveBeenCalled();
});

it("shows the loaded quiz; the browser learns which recordings are shared, not their files", async () => {
  await render(URL);
  expect(loadQuiz).toHaveBeenCalledExactlyOnceWith(URL);
  expect(QuizPreview.mock.calls[0]?.[0]).toEqual({
    url: URL,
    quiz: publicQuiz,
    missingImages: ["picture"],
    audio: [
      { question: "a", recording: 0, ready: true },
      { question: "b", recording: 1, ready: false },
      { question: "c", recording: 0, ready: true },
    ],
    audioProblem: null,
    canGenerate: true,
  });
});

it.each<[string, () => void, object]>([
  [
    "generation is switched off",
    () => vi.stubEnv("NOVEDU_TTS_MODEL", ""),
    { audioProblem: null, canGenerate: false },
  ],
  [
    "the storage does not answer",
    () => audioQuestions.mockResolvedValue({ ok: false, message: "No storage." }),
    { audio: [], audioProblem: "No storage.", canGenerate: false },
  ],
])("offers no generation when %s", async (_case, arrange, props) => {
  arrange();
  await render(URL);
  expect(QuizPreview.mock.calls[0]?.[0]).toMatchObject(props);
});
