import { beforeEach, describe, expect, it, vi } from "vitest";

// The bearer route behind `codes generate-audio`. The auth gate stays REAL over a stubbed
// `getSession`; the code lookup, the quiz load and the audio service are mocked (the
// service's own rules are in lib/speech/quiz-audio.unit.test.ts). Pins that nobody but a
// teacher gets as far as a lookup, what is refused before Speech, and the wire shape.

const mocks = vi.hoisted(() => ({
  getCode: vi.fn(),
  loadQuiz: vi.fn(),
  audioQuestions: vi.fn(),
  generateAudio: vi.fn(),
  recordError: vi.fn(),
}));

vi.mock("@/lib/code-store", () => ({ getCode: mocks.getCode }));
vi.mock("@/lib/quiz-fetch", () => ({ loadQuiz: mocks.loadQuiz }));
vi.mock("@/lib/speech/quiz-audio", () => ({
  audioQuestions: mocks.audioQuestions,
  generateAudio: mocks.generateAudio,
}));
vi.mock("@/lib/telemetry", () => ({ emitEvent: vi.fn(), recordError: mocks.recordError }));
vi.mock("@/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));

import { auth } from "@/auth";
import { bearerSession } from "@/tests/mock-auth-session";
import { GET, POST } from "./route";

const getSession = vi.mocked(auth.api.getSession);
const CODE = "k7f3qz";
const ENTRY = {
  code: CODE,
  module: "quiz",
  createdBy: "another-teacher",
  fileUrl: "https://example.test/quiz.yaml",
  // Not open yet: teachers prepare a quiz before the lesson.
  validFrom: new Date("2999-01-01T00:00:00Z"),
  validUntil: null,
};
const quiz = { questions: [{ id: "plain" }, { id: "ch1/dialogue" }] };

const signIn = (isTeacher: boolean) =>
  getSession.mockResolvedValue(bearerSession({ id: "t1", isTeacher }));

async function call(method: "GET" | "POST", headers: Record<string, string>, body?: unknown) {
  const request = new Request(`http://localhost/api/codes/${CODE}/generate-audio`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
  const handler = method === "GET" ? GET : POST;
  const response = await handler(request, { params: Promise.resolve({ code: CODE }) });
  return { status: response.status, body: await response.json() };
}
const BEARER = { authorization: "Bearer session-token" };
const get = () => call("GET", BEARER);
const post = (body: unknown) => call("POST", BEARER, body);

beforeEach(() => {
  signIn(true);
  mocks.getCode.mockResolvedValue(ENTRY);
  mocks.loadQuiz.mockResolvedValue({ ok: true, quiz });
  mocks.audioQuestions.mockResolvedValue({
    ok: true,
    questions: [{ question: "ch1/dialogue", status: "missing", key: "secret-file-name" }],
  });
  mocks.generateAudio.mockResolvedValue({ status: "generated", characters: 407 });
});

describe.each(["GET", "POST"] as const)("%s access", (method) => {
  const body = method === "POST" ? { question: "ch1/dialogue" } : undefined;

  it.each<[string, number, Record<string, string>, () => void]>([
    ["without a bearer", 401, {}, () => signIn(true)],
    ["with only a session cookie", 401, { cookie: "novedu.session_token=x" }, () => signIn(true)],
    ["with a dead token", 401, BEARER, () => getSession.mockResolvedValue(null)],
    ["as a student", 403, BEARER, () => signIn(false)],
  ])("is refused %s, before any lookup", async (_case, status, headers, arrange) => {
    arrange();
    expect((await call(method, headers, body)).status).toBe(status);
    expect(mocks.getCode).not.toHaveBeenCalled();
    expect(mocks.loadQuiz).not.toHaveBeenCalled();
  });

  it.each<[string, number, () => void]>([
    ["an unknown code", 404, () => mocks.getCode.mockResolvedValue(null)],
    ["an unreachable database", 503, () => mocks.getCode.mockResolvedValue(undefined)],
    [
      "a code of another activity",
      400,
      () => mocks.getCode.mockResolvedValue({ ...ENTRY, module: "tutor" }),
    ],
    [
      "a quiz that does not load",
      422,
      () => mocks.loadQuiz.mockResolvedValue({ ok: false, message: "Broken quiz." }),
    ],
  ])("answers %s with %i", async (_case, status, arrange) => {
    arrange();
    const response = await call(method, BEARER, body);
    expect(response).toEqual({ status, body: { message: expect.any(String) } });
    expect(mocks.audioQuestions).not.toHaveBeenCalled();
    expect(mocks.generateAudio).not.toHaveBeenCalled();
  });
});

describe("GET", () => {
  it("lists the audio questions of the code's own quiz, without file names", async () => {
    expect(await get()).toEqual({
      status: 200,
      body: { results: [{ question: "ch1/dialogue", status: "missing" }] },
    });
    expect(mocks.loadQuiz).toHaveBeenCalledExactlyOnceWith(ENTRY.fileUrl);
    expect(mocks.generateAudio).not.toHaveBeenCalled();
  });

  it("reports a storage problem instead of calling everything missing", async () => {
    mocks.audioQuestions.mockResolvedValue({ ok: false, message: "No storage." });
    expect(await get()).toEqual({ status: 503, body: { message: "No storage." } });
  });

  it("keeps an unexpected error generic", async () => {
    mocks.audioQuestions.mockRejectedValue(new Error("path /mnt/secret"));
    expect(await get()).toEqual({ status: 500, body: { message: "Internal server error" } });
    expect(mocks.recordError).toHaveBeenCalledOnce();
  });
});

describe("POST", () => {
  it("generates the one named question", async () => {
    expect(await post({ question: "ch1/dialogue" })).toEqual({
      status: 200,
      body: { question: "ch1/dialogue", status: "generated", characters: 407 },
    });
    expect(mocks.generateAudio).toHaveBeenCalledExactlyOnceWith(quiz, "ch1/dialogue");
  });

  it.each([
    ["nothing", ""],
    ["no JSON", "{"],
    ["no question", {}],
    ["an empty id", { question: "" }],
    ["a batch", { question: ["plain", "ch1/dialogue"] }],
    ["a list", ["plain"]],
    ["another field", { question: "plain", url: "https://evil.example/quiz.yaml" }],
  ])("refuses a body with %s before any lookup", async (_case, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.getCode).not.toHaveBeenCalled();
  });

  it("refuses an unknown question", async () => {
    const response = await post({ question: "dialogue" });
    expect(response.status).toBe(400);
    expect(response.body.message).toContain('"dialogue"');
    expect(mocks.generateAudio).not.toHaveBeenCalled();
  });

  it.each([
    ["no-audio", 400],
    ["disabled", 503],
    ["storage", 503],
    ["speech", 502],
  ])("maps the failure %s to %i", async (reason, status) => {
    mocks.generateAudio.mockResolvedValue({ status: "failed", reason, message: "Why." });
    expect(await post({ question: "plain" })).toEqual({ status, body: { message: "Why." } });
  });
});
