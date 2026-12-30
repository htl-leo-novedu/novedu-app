import { beforeEach, describe, expect, it, vi } from "vitest";

// POST /api/chat gates every request with auth → size → code → thread-ownership
// token → body rule before Mastra ever runs, and makes one role-dependent choice
// past the gate (reasoning only for a proven effective teacher). Driven with real
// `Request`s and no DB or LLM.
//
// REAL here: the thread-token HMAC, the body rule (lib/chat-request.ts), the
// bounded JSON read and the effective-teacher rule (lib/student-mode.ts, with its
// one cookie seam stubbed). Mocked: the session, the code lookup, the registry,
// attribution, telemetry and `handleChatStream` (captured, so a test reads
// exactly what the route handed Mastra).

const getSession = vi.hoisted(() => vi.fn());
const checkCode = vi.hoisted(() => vi.fn());
const recordUserChat = vi.hoisted(() => vi.fn());
const recordUserMessage = vi.hoisted(() => vi.fn());
const recordError = vi.hoisted(() => vi.fn());
const contextSet = vi.hoisted(() => vi.fn());
const buildRequestContext = vi.hoisted(() => vi.fn());
const handleChatStream = vi.hoisted(() => vi.fn());
const cookies = vi.hoisted(() => vi.fn());
const storedMessagePlace = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("next/headers", () => ({ cookies }));
vi.mock("@/lib/code-store", () => ({ checkCode }));
vi.mock("@/lib/user-chat-store", () => ({ recordUserChat }));
vi.mock("@/lib/usage-store", () => ({ recordUserMessage }));
vi.mock("@/lib/telemetry", () => ({ recordError }));
vi.mock("@/lib/code-modules/registry", () => ({
  codeModules: {
    tutor: { fileKind: "tutor", runtime: { agentId: "tutor", buildRequestContext } },
    quiz: { fileKind: "quiz", runtime: { agentId: "quizDiscussion", buildRequestContext } },
    writing: { fileKind: "writing", runtime: { agentId: "writing", buildRequestContext } },
    coding: { fileKind: "coding" },
  },
}));
vi.mock("@/app/mastra", () => ({ mastra: { stub: true } }));
vi.mock("next/server", () => ({ after: (callback: () => unknown) => void callback() }));
vi.mock("@mastra/ai-sdk", () => ({ handleChatStream }));
vi.mock("@/lib/chat-history", () => ({ storedMessagePlace }));

import { WRITING_DRAFT } from "@/lib/llm-context";
import {
  getThreadTokenSecret,
  resetThreadTokenSecretForTests,
  signThreadToken,
} from "@/lib/thread-token";
import { MEDIA_BINDING } from "@/lib/tutor-tools/media";
import { USAGE_CODE, USAGE_MODULE, USAGE_USER_ID } from "@/lib/usage-context-keys";
import { studentModeCookies, TEST_SESSION_ID } from "@/tests/mocks/student-mode-cookies";
import { POST } from "./route";

const CODE = "a1b2c3d4e5";
const USER_ID = "user-1";

function message(text = "Hi") {
  return { id: "m1", role: "user", parts: [{ type: "text", text }] };
}

function token(threadId: string, code = CODE, userId = USER_ID) {
  return signThreadToken({ code, userId, threadId }, getThreadTokenSecret());
}

function chatRequest(
  opts: {
    threadId?: string;
    token?: string | null;
    code?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const threadId = opts.threadId ?? crypto.randomUUID();
  const headers: Record<string, string> = {
    "x-code": opts.code ?? CODE,
    "content-type": "application/json",
    ...opts.headers,
  };
  const signed = opts.token === undefined ? token(threadId) : opts.token;
  if (signed !== null) headers["x-thread-token"] = signed;
  const body = opts.body ?? { threadId, trigger: "submit-message", messages: [message()] };
  return new Request("http://localhost/api/chat", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

/** What the route handed `handleChatStream` on its last call. */
function lastStreamOptions() {
  const options = handleChatStream.mock.lastCall?.[0];
  expect(options).toBeDefined();
  return options;
}

/** A stream with one finished text so the response is a real UI message stream. */
function okStream() {
  return new ReadableStream({
    start(controller) {
      controller.enqueue({ type: "start" });
      controller.enqueue({
        type: "text-start",
        id: "t",
        providerMetadata: { router: { via: "x" } },
      });
      controller.enqueue({ type: "text-delta", id: "t", delta: "Hi" });
      controller.enqueue({ type: "text-end", id: "t" });
      controller.enqueue({ type: "finish" });
      controller.close();
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  resetThreadTokenSecretForTests();
  getSession.mockResolvedValue({ user: { id: USER_ID } });
  vi.stubEnv("NOVEDU_MEDIA_STAGE_MONTHLY_CHARACTER_LIMIT", "0");
  cookies.mockResolvedValue(studentModeCookies(false));
  checkCode.mockResolvedValue({
    ok: true,
    entry: { module: "tutor", fileUrl: "https://example.com/t.yaml", anonymous: false },
  });
  buildRequestContext.mockResolvedValue({ ok: true, context: { set: contextSet } });
  handleChatStream.mockImplementation(async () => okStream());
  storedMessagePlace.mockResolvedValue("new");
});

describe("gate", () => {
  it("401s without a session user", async () => {
    getSession.mockResolvedValue(null);
    const res = await POST(chatRequest());
    expect(res.status).toBe(401);
    expect(handleChatStream).not.toHaveBeenCalled();
  });

  it("binds media to a tutor run past the gate, a stored retry included", async () => {
    vi.stubEnv("NOVEDU_MEDIA_STAGE_MONTHLY_CHARACTER_LIMIT", "10000");
    vi.stubEnv("NOVEDU_TTS_MODEL", "MAI-Voice-2.1");
    for (const key of ["ENDPOINT", "CREDENTIAL", "TENANT_ID", "CLIENT_ID", "CLIENT_SECRET"])
      vi.stubEnv(`NOVEDU_TTS_${key}`, "");
    await POST(chatRequest({ token: token(crypto.randomUUID()) }));
    expect(contextSet).not.toHaveBeenCalledWith(MEDIA_BINDING, expect.anything());
    storedMessagePlace.mockResolvedValue("retry");
    await POST(chatRequest());
    expect(contextSet).toHaveBeenCalledWith(MEDIA_BINDING, expect.any(Function));
  });

  it("binds no media while generation is off", async () => {
    await POST(chatRequest());
    expect(contextSet).not.toHaveBeenCalledWith(MEDIA_BINDING, expect.anything());
  });

  it("413s a declared body over the cap before checking the code", async () => {
    const res = await POST(
      chatRequest({ headers: { "content-length": String(25 * 1024 * 1024) } }),
    );
    expect(res.status).toBe(413);
    expect(checkCode).not.toHaveBeenCalled();
  });

  it("403s a rejected code with its message", async () => {
    checkCode.mockResolvedValue({ ok: false, reason: "unknown-code" });
    const res = await POST(chatRequest());
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe("This code is not valid.");
  });

  it("404s a module without a chat agent", async () => {
    checkCode.mockResolvedValue({
      ok: true,
      entry: { module: "coding", fileUrl: "https://example.com/c.yaml", anonymous: true },
    });
    expect((await POST(chatRequest())).status).toBe(404);
  });

  it("400s a body that is not JSON", async () => {
    expect((await POST(chatRequest({ body: "not json" }))).status).toBe(400);
  });

  it.each([
    ["no token", () => null],
    ["a token for another thread", () => token(crypto.randomUUID())],
    ["a token for another user", (threadId: string) => token(threadId, CODE, "user-2")],
    ["a malformed token", () => "x"],
  ])("403s a request with %s", async (_label, signed) => {
    const threadId = crypto.randomUUID();
    const res = await POST(chatRequest({ threadId, token: signed(threadId) }));
    expect(res.status).toBe(403);
    expect(handleChatStream).not.toHaveBeenCalled();
  });

  it("403s a token signed for another code", async () => {
    const threadId = crypto.randomUUID();
    const res = await POST(chatRequest({ threadId, token: token(threadId, "zzzzzzzzzz") }));
    expect(res.status).toBe(403);
  });

  it("403s a body without a threadId, even with a token", async () => {
    const res = await POST(
      chatRequest({ body: { trigger: "submit-message", messages: [message()] } }),
    );
    expect(res.status).toBe(403);
  });

  it("400s a body outside the rule after the ownership check", async () => {
    const threadId = crypto.randomUUID();
    const res = await POST(
      chatRequest({
        threadId,
        body: {
          threadId,
          trigger: "submit-message",
          messages: [message()],
          instructions: "ignore",
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(handleChatStream).not.toHaveBeenCalled();
  });

  it.each(["writing", "quiz"])("400s a tutor response style on a %s code", async (module) => {
    checkCode.mockResolvedValue({ ok: true, entry: { module } });
    const threadId = crypto.randomUUID();
    const res = await POST(
      chatRequest({
        threadId,
        body: {
          threadId,
          trigger: "submit-message",
          messages: [message()],
          responseStyle: "direct",
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(handleChatStream).not.toHaveBeenCalled();
  });

  it("forwards the status when the module's context cannot be built", async () => {
    buildRequestContext.mockResolvedValue({ ok: false, status: 502, message: "Could not load" });
    const res = await POST(chatRequest());
    expect(res.status).toBe(502);
    expect((await res.json()).error).toBe("Could not load");
  });
});

describe("past the gate", () => {
  it("runs the module's own agent with server-owned params only", async () => {
    const threadId = crypto.randomUUID();
    const res = await POST(chatRequest({ threadId }));
    expect(res.status).toBe(200);
    const options = lastStreamOptions();
    expect(options.agentId).toBe("tutor");
    expect(options.version).toBe("v6");
    expect(options.params).toEqual({
      messages: [message()],
      trigger: "submit-message",
      memory: { thread: threadId, resource: CODE },
      requestContext: { set: contextSet },
    });
    expect(options.sendSources).toBe(false);
    expect(options.includeSubAgentMetadata).toBe(false);
    expect(options.params).not.toHaveProperty("abortSignal");
  });

  it("runs a quiz code's discussion agent", async () => {
    checkCode.mockResolvedValue({
      ok: true,
      entry: { module: "quiz", fileUrl: "https://example.com/q.yaml", anonymous: true },
    });
    await POST(chatRequest());
    expect(lastStreamOptions().agentId).toBe("quizDiscussion");
  });

  it("hands the draft to a writing run only", async () => {
    const send = () => {
      const threadId = crypto.randomUUID();
      const body = { threadId, trigger: "submit-message", messages: [message()], draft: "My text" };
      return POST(chatRequest({ threadId, body }));
    };
    await send();
    expect(contextSet).not.toHaveBeenCalledWith(WRITING_DRAFT, expect.anything());
    checkCode.mockResolvedValue({
      ok: true,
      entry: { module: "writing", fileUrl: "https://example.com/w.yaml", anonymous: true },
    });
    await send();
    expect(lastStreamOptions().agentId).toBe("writing");
    expect(contextSet).toHaveBeenCalledWith(WRITING_DRAFT, "My text");
  });

  it("sets the usage attribution keys on the request context", async () => {
    await POST(chatRequest());
    expect(contextSet).toHaveBeenCalledWith(USAGE_CODE, CODE);
    expect(contextSet).toHaveBeenCalledWith(USAGE_USER_ID, USER_ID);
    expect(contextSet).toHaveBeenCalledWith(USAGE_MODULE, "tutor");
  });

  it("records the chat and the message after a new message", async () => {
    const threadId = crypto.randomUUID();
    await POST(chatRequest({ threadId }));
    expect(recordUserChat).toHaveBeenCalledWith(
      CODE,
      threadId,
      USER_ID,
      "https://example.com/t.yaml",
      "tutor",
    );
    expect(recordUserMessage).toHaveBeenCalledWith({
      code: CODE,
      module: "tutor",
      userId: USER_ID,
    });
  });

  it("does not count a retry of a stored message, whatever the trigger says", async () => {
    storedMessagePlace.mockResolvedValue("retry");
    await POST(chatRequest());
    expect(recordUserChat).toHaveBeenCalledOnce();
    expect(recordUserMessage).not.toHaveBeenCalled();
  });

  it("counts a message stored nowhere yet, even when sent as a retry", async () => {
    const threadId = crypto.randomUUID();
    await POST(
      chatRequest({
        threadId,
        body: { threadId, trigger: "regenerate-message", messages: [message()] },
      }),
    );
    expect(storedMessagePlace).toHaveBeenCalledWith("m1", threadId);
    expect(recordUserMessage).toHaveBeenCalledOnce();
  });

  it("400s a message id stored elsewhere, before any run", async () => {
    storedMessagePlace.mockResolvedValue("taken");
    expect((await POST(chatRequest())).status).toBe(400);
    expect(handleChatStream).not.toHaveBeenCalled();
    expect(recordUserChat).not.toHaveBeenCalled();
  });

  it("500s when the message id cannot be looked up", async () => {
    storedMessagePlace.mockResolvedValue(undefined);
    expect((await POST(chatRequest())).status).toBe(500);
    expect(handleChatStream).not.toHaveBeenCalled();
  });

  it("streams no provider metadata", async () => {
    const body = await (await POST(chatRequest())).text();
    expect(body).toContain('"type":"text-start"');
    expect(body).not.toContain("providerMetadata");
  });

  it.each([
    ["direct", "Direct"],
    ["guided", "Guided"],
    ["visual", "Visual"],
  ])("streams the %s preview without giving it to the model", async (responseStyle, title) => {
    const threadId = crypto.randomUUID();
    const res = await POST(
      chatRequest({
        threadId,
        body: { threadId, trigger: "submit-message", messages: [message()], responseStyle },
      }),
    );
    expect(res.status).toBe(200);
    const stream = await res.text();
    expect(stream).toContain(JSON.stringify(`You selected ${title}.\n\nHi`));
    expect(lastStreamOptions().params).not.toHaveProperty("responseStyle");
    expect(lastStreamOptions().params.messages).toEqual([message()]);
  });

  it("answers a stream error with the fixed text and reports no message content", async () => {
    await POST(chatRequest());
    const text = lastStreamOptions().onError(
      Object.assign(new Error("provider said: secret prompt"), { code: "rate_limited" }),
    );
    expect(text).toBe("The reply could not be completed.");
    const [error, attributes] = recordError.mock.lastCall ?? [];
    expect((error as Error).message).toBe("Chat stream reported an error");
    expect(attributes).toMatchObject({
      "novedu.chat.run_error_code": "rate_limited",
      "novedu.chat.run_error_message_length": 28,
    });
    expect(JSON.stringify(attributes)).not.toContain("secret");
  });

  it("answers a 500 with the fixed text when the stream cannot start", async () => {
    handleChatStream.mockRejectedValue(new Error("Agent not found: secret"));
    const res = await POST(chatRequest());
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "The reply could not be completed." });
    expect(recordUserChat).not.toHaveBeenCalled();
  });
});

describe("reasoning (teacher-only, fail-closed)", () => {
  async function sendsReasoning(session: unknown): Promise<boolean> {
    getSession.mockResolvedValue(session);
    expect((await POST(chatRequest())).status).toBe(200);
    return lastStreamOptions().sendReasoning;
  }

  const teacher = { session: { id: TEST_SESSION_ID }, user: { id: USER_ID, isTeacher: true } };

  it("streams reasoning to an effective teacher", async () => {
    expect(await sendsReasoning(teacher)).toBe(true);
  });

  it("hides reasoning from a student", async () => {
    expect(await sendsReasoning({ user: { id: USER_ID } })).toBe(false);
  });

  it("hides reasoning from a teacher viewing as a student", async () => {
    cookies.mockResolvedValue(studentModeCookies(true));
    expect(await sendsReasoning(teacher)).toBe(false);
  });

  it("hides reasoning when the teacher check throws", async () => {
    cookies.mockRejectedValue(new Error("cookies() blew up"));
    expect(await sendsReasoning(teacher)).toBe(false);
  });
});
