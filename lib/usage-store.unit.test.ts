import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import {
  hourBucket,
  recordBoardDrawing,
  recordLlmUsage,
  recordQuizAnswer,
  recordUserMessage,
  recordWritingSave,
  recordYouthProtectionCheck,
} from "@/lib/usage-store";

const db = setupTestDb();

const CODE = "a1b2c3d4e5";
const USER = "student-oid-1";
const AT = new Date("2026-07-01T09:15:00.000Z");
const HOUR = new Date("2026-07-01T09:00:00.000Z");

const COUNTERS = `input_tokens_new, input_tokens_cached, output_tokens, tool_calls, user_messages,
  quiz_answers, writing_saves, coding_requests, board_drawings, tts_characters`;

const byCode = () =>
  db.query(`SELECT code, hour, module, provider, model, ${COUNTERS} FROM novedu_usage_by_code`);
const byUser = () => db.query(`SELECT * FROM novedu_usage_by_user`);

const zeros = {
  input_tokens_new: "0",
  input_tokens_cached: "0",
  output_tokens: "0",
  tool_calls: 0,
  user_messages: 0,
  quiz_answers: 0,
  writing_saves: 0,
  coding_requests: 0,
  board_drawings: 0,
  tts_characters: "0",
};

const llm = (overrides: Partial<Parameters<typeof recordLlmUsage>[0]> = {}) =>
  recordLlmUsage({
    code: CODE,
    module: "tutor",
    userId: USER,
    inputNew: 70,
    inputCached: 30,
    output: 50,
    toolCalls: 2,
    at: AT,
    ...overrides,
  });

const columns = async (table: string) =>
  (
    await db.query("SELECT column_name FROM information_schema.columns WHERE table_name = $1", [
      table,
    ])
  ).map((r) => r.column_name);

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("hourBucket", () => {
  it("truncates to the top of the UTC hour", () => {
    expect(hourBucket(new Date("2026-07-01T09:37:41.512Z"))).toEqual(HOUR);
    expect(hourBucket(new Date(Date.UTC(2026, 0, 1, 23, 59, 59))).toISOString()).toBe(
      "2026-01-01T23:00:00.000Z",
    );
  });
});

describe("recordLlmUsage", () => {
  it("meters both tables, the per-user row without code, module, provider or model", async () => {
    await llm({ provider: "Azure Foundry", model: "gpt-6-luna" });
    expect(await byCode()).toEqual([
      {
        ...zeros,
        code: CODE,
        hour: HOUR,
        module: "tutor",
        provider: "Azure Foundry",
        model: "gpt-6-luna",
        input_tokens_new: "70",
        input_tokens_cached: "30",
        output_tokens: "50",
        tool_calls: 2,
      },
    ]);
    // The anonymity invariant: the per-user bucket has no activity dimension at all.
    expect(await byUser()).toEqual([
      {
        ...zeros,
        user_id: USER,
        hour: HOUR,
        input_tokens_new: "70",
        input_tokens_cached: "30",
        output_tokens: "50",
        tool_calls: 2,
      },
    ]);
  });

  it("meters ONLY usage_by_code when there is no userId", async () => {
    await llm({ userId: undefined, module: "coding" });
    expect(await byCode()).toHaveLength(1);
    expect(await byUser()).toEqual([]);
  });

  it("adds up within the hour bucket and starts a new bucket in the next hour", async () => {
    await llm();
    await llm({ at: new Date("2026-07-01T09:59:59Z") });
    await llm({ at: new Date("2026-07-01T10:00:00Z") });
    const rows = await db.query(
      "SELECT hour, output_tokens FROM novedu_usage_by_user ORDER BY hour",
    );
    expect(rows).toEqual([
      { hour: HOUR, output_tokens: "100" },
      { hour: new Date("2026-07-01T10:00:00Z"), output_tokens: "50" },
    ]);
  });

  it("keeps the first provider/model of a bucket; a later call without one changes nothing", async () => {
    await recordUserMessage({ code: CODE, module: "tutor", userId: USER });
    await llm({ at: new Date(), provider: "SCCH", model: "m-1" });
    await llm({ at: new Date(), provider: "OpenRouter", model: "m-2" });
    await recordUserMessage({ code: CODE, module: "tutor", userId: USER });
    expect(
      await db.query("SELECT provider, model, user_messages FROM novedu_usage_by_code"),
    ).toEqual([{ provider: "SCCH", model: "m-1", user_messages: 2 }]);
  });

  it("counts a coding request on both tables in the same increment as the tokens", async () => {
    await llm({ module: "coding", codingRequests: 1 });
    await llm({ module: "coding" });
    expect(
      await db.query("SELECT coding_requests, output_tokens FROM novedu_usage_by_code"),
    ).toEqual([{ coding_requests: 1, output_tokens: "100" }]);
    expect(await db.query("SELECT coding_requests FROM novedu_usage_by_user")).toEqual([
      { coding_requests: 1 },
    ]);
  });

  it("never throws on a database error and reports a fixed failure without the user id", async () => {
    db.breakConnection();
    await expect(llm()).resolves.toBeUndefined();

    // One report per failed table; each carries the fixed message and the SQLSTATE only.
    expect(recordError).toHaveBeenCalledTimes(2);
    for (const [error, attributes] of recordError.mock.calls) {
      expect((error as Error).message).toBe("usage: recordLlmUsage failed");
      expect((error as Error).cause).toBeUndefined();
      expect(attributes).toEqual({ store: "usage", op: "recordLlmUsage", sqlState: "none" });
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(USER);
  });
});

describe("discrete counters", () => {
  it.each([
    [
      "recordUserMessage",
      () => recordUserMessage({ code: CODE, module: "writing", userId: USER }),
      "writing",
      "user_messages",
    ],
    [
      "recordBoardDrawing",
      () => recordBoardDrawing({ code: CODE, module: "tutor", userId: USER }),
      "tutor",
      "board_drawings",
    ],
    [
      "recordQuizAnswer",
      () => recordQuizAnswer({ code: CODE, userId: USER }),
      "quiz",
      "quiz_answers",
    ],
    [
      "recordWritingSave",
      () => recordWritingSave({ code: CODE, userId: USER }),
      "writing",
      "writing_saves",
    ],
  ] as const)("%s bumps %s on both tables", async (_name, call, module, column) => {
    await call();
    await call();
    expect(await byCode()).toEqual([
      expect.objectContaining({
        ...zeros,
        code: CODE,
        module,
        provider: null,
        model: null,
        [column]: 2,
      }),
    ]);
    expect(await byUser()).toEqual([
      expect.objectContaining({ ...zeros, user_id: USER, [column]: 2 }),
    ]);
  });
});

describe("recordYouthProtectionCheck", () => {
  it("adds checks and input tokens to the code's bucket only, leaving chat columns alone", async () => {
    await llm({ provider: "SCCH", model: "m" });
    await recordYouthProtectionCheck({ code: CODE, module: "tutor", inputTokens: 9_500, at: AT });
    await recordYouthProtectionCheck({ code: CODE, module: "tutor", inputTokens: 9_400, at: AT });
    const [row] = await db.query(
      "SELECT provider, model, input_tokens_new, yp_checks, yp_input_tokens FROM novedu_usage_by_code",
    );
    expect(row).toEqual({
      provider: "SCCH",
      model: "m",
      input_tokens_new: "70",
      yp_checks: 2,
      yp_input_tokens: "18900",
    });
    // The per-user row holds only the chat generation; the checks never reach it.
    expect(await byUser()).toEqual([expect.objectContaining({ input_tokens_new: "70" })]);
    expect(await columns("novedu_usage_by_user")).not.toContain("yp_checks");
  });
});

describe("table structure", () => {
  // Never a (user × code) row: each bucket table lacks the other's dimension.
  it("usage_by_code has no user column; usage_by_user no code, module, provider or model", async () => {
    expect(await columns("novedu_usage_by_code")).not.toContain("user_id");
    expect(await columns("novedu_usage_by_user")).toEqual(
      expect.not.arrayContaining(["code", "module", "provider", "model"]),
    );
  });
});
