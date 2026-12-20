import { beforeEach, describe, expect, it, vi } from "vitest";

// The audio actions of Preview Quiz Questions: who may call them, and that every call
// loads the quiz itself. The real teacher gate decides over a stubbed session and
// cookie; loading, generating and deleting are in lib/speech/quiz-audio.unit.test.ts.

const getSession = vi.hoisted(() => vi.fn());
const cookies = vi.hoisted(() => vi.fn());
const loadQuiz = vi.hoisted(() => vi.fn());
const audio = vi.hoisted(() => ({
  loadAudio: vi.fn(),
  generateAudio: vi.fn(),
  deleteAudio: vi.fn(),
}));
vi.mock("@/auth", () => ({ auth: { api: { getSession } } }));
vi.mock("next/headers", () => ({ cookies, headers: async () => new Headers() }));
vi.mock("@/lib/quiz-fetch", () => ({ loadQuiz }));
vi.mock("@/lib/speech/quiz-audio", () => audio);

import {
  deletePreviewAudio,
  generatePreviewAudio,
  loadPreviewAudio,
} from "@/lib/quiz-preview-actions";
import { studentModeCookies, TEST_SESSION_ID } from "@/tests/mocks/student-mode-cookies";

const URL = "https://example.com/quiz.yaml";
const quiz = { questions: [] };
const signIn = (isTeacher: boolean) =>
  getSession.mockResolvedValue({ session: { id: TEST_SESSION_ID }, user: { id: "u1", isTeacher } });

beforeEach(() => {
  signIn(true);
  cookies.mockResolvedValue(studentModeCookies(false));
  loadQuiz.mockResolvedValue({ ok: true, quiz });
  audio.loadAudio.mockResolvedValue({ status: "missing" });
  audio.generateAudio.mockResolvedValue({ status: "generated", characters: 5 });
  audio.deleteAudio.mockResolvedValue({ ok: true });
});

const ACTIONS = [
  ["loadPreviewAudio", loadPreviewAudio, audio.loadAudio],
  ["generatePreviewAudio", generatePreviewAudio, audio.generateAudio],
  ["deletePreviewAudio", deletePreviewAudio, audio.deleteAudio],
] as const;

describe.each(ACTIONS)("%s", (_name, action, service) => {
  it("works on the question of the quiz it loads from the URL", async () => {
    expect(await action({ url: ` ${URL} `, questionId: "ch1/q" })).not.toHaveProperty("message");
    expect(loadQuiz).toHaveBeenCalledExactlyOnceWith(URL);
    expect(service).toHaveBeenCalledExactlyOnceWith(quiz, "ch1/q");
  });

  it.each<[string, () => void]>([
    ["nobody", () => getSession.mockResolvedValue(null)],
    ["a student", () => signIn(false)],
    ["a teacher in student mode", () => cookies.mockResolvedValue(studentModeCookies(true))],
  ])("refuses %s before fetching anything", async (_case, arrange) => {
    arrange();
    expect(await action({ url: URL, questionId: "q" })).toMatchObject({
      message: expect.stringContaining("teacher account"),
    });
    expect(loadQuiz).not.toHaveBeenCalled();
  });

  it.each(["", "file:///etc/passwd", "quiz.yaml"])(
    "refuses the source %j before fetching it",
    async (url) => {
      expect(await action({ url, questionId: "q" })).toMatchObject({
        message: expect.stringContaining("http(s)"),
      });
      expect(loadQuiz).not.toHaveBeenCalled();
    },
  );

  it("says why the quiz does not load", async () => {
    loadQuiz.mockResolvedValue({ ok: false, message: "Broken quiz." });
    expect(await action({ url: URL, questionId: "q" })).toMatchObject({ message: "Broken quiz." });
    expect(service).not.toHaveBeenCalled();
  });
});

it("passes on a failed generation", async () => {
  audio.generateAudio.mockResolvedValue({ status: "failed", reason: "speech", message: "Busy." });
  expect(await generatePreviewAudio({ url: URL, questionId: "q" })).toEqual({
    ok: false,
    message: "Busy.",
  });
});
