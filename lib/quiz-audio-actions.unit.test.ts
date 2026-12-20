import { beforeEach, describe, expect, it, vi } from "vitest";

// The student's Play button. Session, code gate, quiz load and the audio service are
// mocked; the thread token is real. Nothing here can name a source, a file or a voice:
// the service's own rules are in lib/speech/quiz-audio.unit.test.ts.

const getSession = vi.hoisted(() => vi.fn());
const checkCode = vi.hoisted(() => vi.fn());
const loadQuiz = vi.hoisted(() => vi.fn());
const loadAudio = vi.hoisted(() => vi.fn());
vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("@/lib/code-store", () => ({ checkCode }));
vi.mock("@/lib/quiz-fetch", () => ({ loadQuiz }));
vi.mock("@/lib/speech/quiz-audio", () => ({ loadAudio }));

import { loadQuizAudio } from "@/lib/quiz-audio-actions";
import { newThread } from "@/lib/thread-token";

const CODE = "a1b2c3d4e5";
const quiz = { questions: [] };
const entry = { code: CODE, module: "quiz", fileUrl: "https://example.com/quiz.yaml" };

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "test-secret");
  getSession.mockResolvedValue({ user: { id: "student-1" } });
  checkCode.mockResolvedValue({ ok: true, entry });
  loadQuiz.mockResolvedValue({ ok: true, quiz });
  loadAudio.mockResolvedValue({ status: "missing" });
});

const play = (thread = newThread(CODE, "student-1"), extra: object = {}) =>
  loadQuizAudio({ code: CODE, ...thread, questionId: "ch1/q", ...extra });

describe("loadQuizAudio", () => {
  it("loads the question's audio from the verified code's own quiz", async () => {
    const audio = new Uint8Array([1, 2]);
    loadAudio.mockResolvedValue({ status: "ready", audio });
    const result = await play(undefined, { fileUrl: "https://evil.example/x.yaml", key: "../x" });
    expect(result).toEqual({ status: "ready", audio });
    expect(loadQuiz).toHaveBeenCalledExactlyOnceWith(entry.fileUrl);
    expect(loadAudio).toHaveBeenCalledExactlyOnceWith(quiz, "ch1/q");
  });

  it.each<[string, () => void]>([
    ["nobody is signed in", () => getSession.mockResolvedValue(null)],
    ["the code has expired", () => checkCode.mockResolvedValue({ ok: false, reason: "expired" })],
    [
      "the code is for another activity",
      () => checkCode.mockResolvedValue({ ok: true, entry: { ...entry, module: "tutor" } }),
    ],
    // The token below was minted for student-1.
    ["another student uses the token", () => getSession.mockResolvedValue({ user: { id: "s2" } })],
  ])("refuses before loading the quiz when %s", async (_case, arrange) => {
    arrange();
    expect(await play()).toMatchObject({ status: "error" });
    expect(loadQuiz).not.toHaveBeenCalled();
  });

  it.each<[string, () => { threadId: string; threadToken: string }]>([
    ["another code", () => newThread("bbbbbbbbbb", "student-1")],
    ["another thread", () => ({ ...newThread(CODE, "student-1"), threadId: "other" })],
    ["a malformed thread", () => ({ threadId: "../x", threadToken: "" })],
    ["no thread", () => ({}) as { threadId: string; threadToken: string }],
  ])("refuses the token of %s", async (_case, thread) => {
    expect(await play(thread())).toMatchObject({ status: "error" });
    expect(loadQuiz).not.toHaveBeenCalled();
  });

  it("passes on why the quiz does not load", async () => {
    loadQuiz.mockResolvedValue({ ok: false, message: "Broken quiz." });
    expect(await play()).toEqual({ status: "error", message: "Broken quiz." });
    expect(loadAudio).not.toHaveBeenCalled();
  });
});
