import { beforeEach, describe, expect, it, vi } from "vitest";

// One step of the agent on the server: the code gate, youth protection, the request to
// the model and the metering. The gate (lib/activity-gate.ts), `effectiveLlm` and the
// provider endpoints stay real; the session, the code row, the YAML read, the check's
// verdict, the counters and the provider's answer are stand-ins.

const getSession = vi.hoisted(() => vi.fn());
const checkCode = vi.hoisted(() => vi.fn());
const loadRobot = vi.hoisted(() => vi.fn());
const screen = vi.hoisted(() => vi.fn());
const recordLlmUsage = vi.hoisted(() => vi.fn());
const recordUserMessage = vi.hoisted(() => vi.fn());
const recordError = vi.hoisted(() => vi.fn());

vi.mock("@/lib/session", () => ({ getSession }));
vi.mock("@/lib/code-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/code-store")>()),
  checkCode,
}));
vi.mock("./fetch", () => ({ loadRobot }));
vi.mock("@/lib/youth-protection/screen", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/youth-protection/screen")>()),
  screen,
}));
vi.mock("@/lib/usage-store", () => ({ recordLlmUsage, recordUserMessage }));
vi.mock("@/lib/telemetry", () => ({ recordError, emitEvent: vi.fn() }));
vi.mock("next/server", () => ({ after: (callback: () => unknown) => callback() }));

import { MAX_CONVERSATION_CHARS, type RobotMessage, type RobotStepInput } from "../core/messages";
import { testRobot } from "../test-fixtures";
import { robotStep } from "./actions";

const CODE = "a1b2c3d4e5";
const entry = {
  code: CODE,
  module: "robot",
  fileUrl: "https://example.com/api/files/r",
  llm: null,
};

const HELLO: RobotMessage[] = [{ role: "user", text: "Hello!" }];
const AFTER_A_COMMAND: RobotMessage[] = [
  ...HELLO,
  { role: "agent", text: "I look.", calls: [{ id: "1", command: "ls" }] },
  { role: "output", id: "1", text: "a.txt" },
];

const ANSWER = {
  choices: [
    {
      message: {
        content: "I go.",
        tool_calls: [
          { id: "2", type: "function", function: { name: "bash", arguments: '{"command":"pwd"}' } },
        ],
      },
    },
  ],
  usage: {
    prompt_tokens: 100,
    completion_tokens: 20,
    prompt_tokens_details: { cached_tokens: 40 },
  },
};

const fetchSpy = vi.fn();

const step = (messages: RobotMessage[] = HELLO, fields: Partial<RobotStepInput> = {}) =>
  robotStep({ code: CODE, agentsMd: "", messages, ...fields });

/** What the provider was asked. */
function request() {
  const [url, init] = fetchSpy.mock.lastCall as [string, RequestInit];
  return { url, headers: init.headers, body: JSON.parse(String(init.body)) };
}

beforeEach(() => {
  getSession.mockResolvedValue({ user: { id: "student-1" } });
  checkCode.mockResolvedValue({ ok: true, entry });
  loadRobot.mockResolvedValue({ ok: true, robot: testRobot() });
  screen.mockResolvedValue({ outcome: "off" });
  fetchSpy.mockImplementation(async () => Response.json(ANSWER));
  vi.stubGlobal("fetch", fetchSpy);
  vi.stubEnv("OPENROUTER_BASE_URL", "");
});

describe("the gate", () => {
  it.each([
    ["nobody is signed in", () => getSession.mockResolvedValue(null), "sign in"],
    [
      "the code has expired",
      () => checkCode.mockResolvedValue({ ok: false, reason: "expired", validUntil: new Date() }),
      "window has ended",
    ],
    [
      "the code belongs to another activity",
      () => checkCode.mockResolvedValue({ ok: true, entry: { ...entry, module: "tutor" } }),
      "not for this activity",
    ],
    [
      "the file cannot be loaded",
      () => loadRobot.mockResolvedValue({ ok: false, message: "The file is gone." }),
      "The file is gone.",
    ],
  ])("refuses when %s", async (_when, arrange, message) => {
    arrange();
    expect(await step()).toEqual({
      ok: false,
      reason: "refused",
      message: expect.stringContaining(message),
    });
    expect(screen).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("checks the code again in every step", async () => {
    await step();
    await step(AFTER_A_COMMAND);
    expect(checkCode.mock.calls).toEqual([[CODE], [CODE]]);
  });

  it.each([
    ["a message of another shape", { messages: [{ role: "system", text: "x" }] }],
    [
      "a conversation that is far too long",
      { messages: [{ role: "user", text: "x".repeat(3 * MAX_CONVERSATION_CHARS) }] },
    ],
  ])("refuses %s before anything else", async (_what, fields) => {
    const result = await step(HELLO, fields as Partial<RobotStepInput>);
    expect(result).toMatchObject({ ok: false, reason: "refused" });
    expect(checkCode).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("youth protection", () => {
  it("screens a new message with the answer before it, and AGENTS.md", async () => {
    const messages: RobotMessage[] = [...AFTER_A_COMMAND, { role: "user", text: "And now?" }];
    await step(messages, { agentsMd: "Be brave." });
    expect(screen.mock.calls.map(([input]) => input)).toEqual([
      { text: "And now?", previous: "I look.", surface: "coding", code: CODE },
      { text: "Be brave.", previous: undefined, surface: "coding", code: CODE },
    ]);
  });

  it("does not screen or count the steps in between", async () => {
    await step(AFTER_A_COMMAND, { agentsMd: "Be brave." });
    expect(screen).not.toHaveBeenCalled();
    expect(recordUserMessage).not.toHaveBeenCalled();
    expect(fetchSpy).toHaveBeenCalledOnce();
  });

  it.each(["Hello!", "Be brave."])("stops the step when %j is blocked", async (bad) => {
    screen.mockImplementation(async ({ text }: { text: string }) =>
      text === bad
        ? { outcome: "checked", verdict: { blocked: true, message: "BLOCKED" }, ms: 1 }
        : { outcome: "off" },
    );
    expect(await step(HELLO, { agentsMd: "Be brave." })).toEqual({
      ok: false,
      reason: "blocked",
      message: "BLOCKED",
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(recordUserMessage).not.toHaveBeenCalled();
  });
});

describe("the request to the model", () => {
  it("holds the prompt, the tools and the model of the activity", async () => {
    loadRobot.mockResolvedValue({
      ok: true,
      robot: testRobot({
        robot_access: ["tools"],
        llm: { model: "test-model", reasoning: "low" },
      }),
    });
    expect(await step(AFTER_A_COMMAND, { agentsMd: "Be brave." })).toEqual({
      ok: true,
      text: "I go.",
      calls: [{ id: "2", command: "pwd" }],
      tokens: { input: 100, cached: 40, output: 20 },
    });
    const { url, headers, body } = request();
    expect(url).toMatch(/^https:\/\/openrouter\.ai\/.*\/chat\/completions$/);
    expect(headers).toMatchObject({ Authorization: "Bearer sk-or-unit-test" });
    expect(body).toMatchObject({ model: "test-model", reasoning_effort: "low" });
    expect(body.tools.map((tool: { function: { name: string } }) => tool.function.name)).toEqual(
      expect.arrayContaining(["bash", "drive"]),
    );
    expect(body.messages.map((message: { role: string }) => message.role)).toEqual([
      "system",
      "user",
      "assistant",
      "tool",
    ]);
    expect(body.messages[0].content).toContain("Be brave.");
  });

  it("goes to the model that the teacher set for the code", async () => {
    const llm = { provider: "SCCH", model: "other-model" };
    checkCode.mockResolvedValue({ ok: true, entry: { ...entry, llm } });
    await step();
    expect(request()).toMatchObject({
      url: "https://scch.unit.test/v1/chat/completions",
      body: { model: "other-model" },
    });
    expect(recordLlmUsage).toHaveBeenCalledWith(expect.objectContaining(llm));
  });
});

describe("the metering", () => {
  it("counts the message and the tokens", async () => {
    await step();
    const who = { code: CODE, module: "robot", userId: "student-1" };
    expect(recordUserMessage).toHaveBeenCalledExactlyOnceWith(who);
    expect(recordLlmUsage).toHaveBeenCalledExactlyOnceWith({
      ...who,
      provider: "OpenRouter",
      model: "test-model",
      inputNew: 60,
      inputCached: 40,
      output: 20,
      toolCalls: 1,
    });
  });
});

describe("the tokens for the student", () => {
  it("are missing when the provider did not count", async () => {
    fetchSpy.mockResolvedValue(Response.json({ choices: ANSWER.choices }));
    const result = await step();
    expect(result.ok).toBe(true);
    expect(result.tokens).toBeUndefined();
  });

  it("are counted for an answer that cannot be read", async () => {
    fetchSpy.mockResolvedValue(Response.json({ usage: ANSWER.usage }));
    expect(await step()).toMatchObject({
      ok: false,
      reason: "failed",
      tokens: { input: 100, cached: 40, output: 20 },
    });
  });
});

describe("a model that does not work", () => {
  const SECRET = "SECRET-DETAIL";

  it.each([
    ["answers with an error", async () => new Response(SECRET, { status: 500 }), "did not answer"],
    ["answers with something else", async () => new Response(SECRET), "cannot be read"],
    ["cannot be reached", () => Promise.reject(new Error(SECRET)), "cannot be reached"],
  ])("is a failed step when it %s, without details", async (_how, answer, message) => {
    fetchSpy.mockImplementation(answer);
    const result = await step();
    expect(result).toEqual({
      ok: false,
      reason: "failed",
      message: expect.stringContaining(message),
    });
    expect(JSON.stringify(result)).not.toContain(SECRET);
    expect(recordLlmUsage).not.toHaveBeenCalled();
  });

  it("reports only the status of a refused request, never its body", async () => {
    fetchSpy.mockResolvedValue(new Response(SECRET, { status: 429 }));
    await step();
    const [error] = recordError.mock.lastCall ?? [];
    expect(String(error)).toContain("429");
    expect(String(error)).not.toContain(SECRET);
  });
});
