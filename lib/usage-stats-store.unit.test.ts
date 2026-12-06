import { beforeEach, describe, expect, it, vi } from "vitest";
import { OTHER_KEY } from "@/lib/usage-range";
import {
  getDashboardKpis,
  getModelTokensForProvider,
  getTokensByModel,
  getTokensByProvider,
  getTokenTimeSeries,
  getUsageBreakdown,
  getYouthProtectionUsage,
} from "@/lib/usage-stats-store";
import { seedCode, seedMessage, seedThread } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

const NOW = new Date("2026-07-04T14:30:00Z");

type Row = {
  code?: string;
  hour?: string;
  module?: string;
  provider?: string | null;
  model?: string | null;
  inputNew?: number;
  inputCached?: number;
  output?: number;
  quizAnswers?: number;
  ypChecks?: number;
  ypInputTokens?: number;
};

/** One `novedu_usage_by_code` bucket; defaults to a tutor code an hour before NOW. */
async function usage(r: Row) {
  await db.query(
    `INSERT INTO novedu_usage_by_code
       (code, hour, module, provider, model, input_tokens_new, input_tokens_cached, output_tokens, quiz_answers,
        yp_checks, yp_input_tokens)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [
      r.code ?? "c1",
      r.hour ?? "2026-07-04T13:00:00Z",
      r.module ?? "tutor",
      r.provider ?? null,
      r.model ?? null,
      r.inputNew ?? 0,
      r.inputCached ?? 0,
      r.output ?? 0,
      r.quizAnswers ?? 0,
      r.ypChecks ?? 0,
      r.ypInputTokens ?? 0,
    ],
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

/** Every read, for the shared failure case. */
const reads = {
  getTokenTimeSeries: () => getTokenTimeSeries({ range: "24h", now: NOW }),
  getUsageBreakdown: () => getUsageBreakdown({ range: "7d", now: NOW }),
  getTokensByModel: () => getTokensByModel({ range: "7d", now: NOW }),
  getTokensByProvider: () => getTokensByProvider({ range: "7d", now: NOW }),
  getModelTokensForProvider: () =>
    getModelTokensForProvider({ range: "30d", now: NOW, provider: "SCCH" }),
  getDashboardKpis: () => getDashboardKpis({ range: "24h", now: NOW }),
  getYouthProtectionUsage: () => getYouthProtectionUsage({ range: "24h", now: NOW }),
};

it.each(Object.entries(reads))(
  "%s returns undefined instead of throwing when the database is down",
  async (_name, read) => {
    db.breakConnection();
    await expect(read()).resolves.toBeUndefined();
  },
);

describe("getTokenTimeSeries", () => {
  it("sums each hour of the last 24, zero-fills the gaps and leaves out older buckets", async () => {
    await usage({ hour: "2026-07-04T14:00:00Z", inputNew: 10, inputCached: 20, output: 5 });
    await usage({ code: "c2", hour: "2026-07-04T14:00:00Z", output: 1 });
    await usage({ hour: "2026-07-03T15:00:00Z", inputNew: 3 });
    await usage({ hour: "2026-07-03T14:00:00Z", inputNew: 999 }); // 25 hours back: outside
    const series = await getTokenTimeSeries({ range: "24h", now: NOW });
    expect(series).toHaveLength(24);
    expect(series?.[0]).toMatchObject({ label: "15:00", inputNew: 3, inputCached: 0, output: 0 });
    expect(series?.[23]).toMatchObject({
      label: "14:00",
      inputNew: 10,
      inputCached: 20,
      output: 6,
    });
    expect(series?.slice(1, 23).every((b) => b.inputNew + b.inputCached + b.output === 0)).toBe(
      true,
    );
  });

  it("groups hours into UTC days for the 7-day range and filters by code", async () => {
    await usage({ hour: "2026-07-04T00:00:00Z", inputNew: 4 });
    await usage({ hour: "2026-07-04T23:00:00Z", inputNew: 3 });
    await usage({ code: "c2", hour: "2026-07-04T10:00:00Z", inputNew: 100 });
    const series = await getTokenTimeSeries({ range: "7d", now: NOW, code: "c1" });
    expect(series).toHaveLength(7);
    expect(series?.[6]).toMatchObject({ label: "Jul 4", inputNew: 7 });
  });
});

describe("getUsageBreakdown", () => {
  it("sums by module and labels codes by note, falling back to the code", async () => {
    await seedCode({ code: "c1", note: "Quiz One", module: "quiz" });
    await seedCode({ code: "c3", note: "  " });
    await usage({ code: "c1", module: "quiz", inputNew: 60, output: 40 });
    await usage({ code: "c1", module: "quiz", hour: "2026-07-04T12:00:00Z", inputCached: 0 });
    // c2 has no code row any more (deleted): its own code is the label.
    await usage({ code: "c2", module: "quiz", output: 50 });
    await usage({ code: "c3", module: "tutor", output: 30 });
    const b = await getUsageBreakdown({ range: "7d", now: NOW });
    expect(b?.byModule).toEqual([
      { key: "quiz", label: "quiz", total: 150 },
      { key: "tutor", label: "tutor", total: 30 },
    ]);
    expect(b?.byCode.map((s) => [s.key, s.label, s.total])).toEqual([
      ["c1", "Quiz One", 100],
      ["c2", "c2", 50],
      ["c3", "c3", 30],
    ]);
  });

  it("drops modules and codes without tokens (a save-only code makes no phantom slice)", async () => {
    await usage({ code: "c1", module: "tutor", output: 100 });
    await usage({ code: "c2", module: "writing" });
    const b = await getUsageBreakdown({ range: "7d", now: NOW });
    expect(b?.byModule).toEqual([{ key: "tutor", label: "tutor", total: 100 }]);
    expect(b?.byCode.map((s) => s.key)).toEqual(["c1"]);
  });

  it("folds codes beyond the top 9 into Other", async () => {
    for (let i = 0; i < 11; i++) await usage({ code: `c${i}`, output: 100 - i });
    const b = await getUsageBreakdown({ range: "30d", now: NOW });
    expect(b?.byCode).toHaveLength(10);
    expect(b?.byCode.at(-1)).toMatchObject({ key: OTHER_KEY, total: 91 + 90 });
  });
});

describe("getTokensByModel / getTokensByProvider", () => {
  it("totals per model and per provider, NULL as (unknown), zero totals dropped", async () => {
    // Two providers serving the same model id: only the provider split is the cost split.
    await usage({ provider: "SCCH", model: "gpt-6-luna", output: 300 });
    await usage({ code: "c2", provider: "Azure Foundry", model: "gpt-6-luna", output: 200 });
    await usage({ code: "c3", output: 40 });
    await usage({ code: "c4", provider: "OpenRouter", model: "idle-model" });

    expect(await getTokensByModel({ range: "7d", now: NOW })).toEqual(
      expect.arrayContaining([
        { key: "gpt-6-luna", label: "gpt-6-luna", total: 500 },
        { key: "(unknown)", label: "(unknown)", total: 40 },
      ]),
    );
    expect(await getTokensByModel({ range: "7d", now: NOW })).toHaveLength(2);
    expect(await getTokensByProvider({ range: "7d", now: NOW })).toEqual([
      { key: "SCCH", label: "SCCH", total: 300 },
      { key: "Azure Foundry", label: "Azure Foundry", total: 200 },
      { key: "(unknown)", label: "(unknown)", total: 40 },
    ]);
  });

  it("folds models beyond the top 9 into Other", async () => {
    for (let i = 0; i < 11; i++) await usage({ code: `c${i}`, model: `m${i}`, output: 100 - i });
    const slices = await getTokensByModel({ range: "30d", now: NOW });
    expect(slices).toHaveLength(10);
    expect(slices?.at(-1)).toMatchObject({ key: OTHER_KEY, total: 91 + 90 });
  });
});

describe("getModelTokensForProvider", () => {
  it("sums each model's three counters for that provider only, NULL model kept, zero rows dropped", async () => {
    await usage({ provider: "SCCH", model: "Qwen/Qwen3.8-27B-FP8", inputNew: 10, inputCached: 20 });
    await usage({ code: "c2", provider: "SCCH", model: "Qwen/Qwen3.8-27B-FP8", output: 5 });
    await usage({ code: "c3", provider: "SCCH", inputNew: 1 });
    await usage({ code: "c4", provider: "SCCH", model: "idle/model" });
    await usage({ code: "c5", provider: "OpenRouter", model: "other", output: 9 });
    expect(await getModelTokensForProvider({ range: "30d", now: NOW, provider: "SCCH" })).toEqual(
      expect.arrayContaining([
        { model: "Qwen/Qwen3.8-27B-FP8", inputNew: 10, inputCached: 20, output: 5 },
        { model: null, inputNew: 1, inputCached: 0, output: 0 },
      ]),
    );
    expect(
      await getModelTokensForProvider({ range: "30d", now: NOW, provider: "SCCH" }),
    ).toHaveLength(2);
  });
});

describe("getDashboardKpis", () => {
  it("counts chats with a user message in the window and quiz answers of quiz codes", async () => {
    await seedThread({ id: "t-in", resourceId: "c1" });
    await seedMessage({
      id: "m1",
      threadId: "t-in",
      role: "user",
      createdAt: "2026-07-04T10:00:00Z",
    });
    await seedMessage({
      id: "m2",
      threadId: "t-in",
      role: "user",
      createdAt: "2026-07-04T11:00:00Z",
    });
    await seedThread({ id: "t-old", resourceId: "c1" });
    await seedMessage({
      id: "m3",
      threadId: "t-old",
      role: "user",
      createdAt: "2026-07-01T10:00:00Z",
    });
    await seedThread({ id: "t-bot", resourceId: "c1" });
    await seedMessage({
      id: "m4",
      threadId: "t-bot",
      role: "assistant",
      createdAt: "2026-07-04T10:00:00Z",
    });
    await usage({ code: "q1", module: "quiz", quizAnswers: 7 });
    await usage({ code: "q1", module: "quiz", hour: "2026-07-04T10:00:00Z", quizAnswers: 5 });
    await usage({ code: "q1", module: "quiz", hour: "2026-07-01T10:00:00Z", quizAnswers: 100 });

    await expect(getDashboardKpis({ range: "24h", now: NOW })).resolves.toEqual({
      chats: 1,
      quizAnswers: 12,
    });
  });

  it("is zero on an empty database", async () => {
    await expect(getDashboardKpis({ range: "24h", now: NOW })).resolves.toEqual({
      chats: 0,
      quizAnswers: 0,
    });
  });
});

describe("getYouthProtectionUsage", () => {
  it("sums checks and input tokens of every code in the window", async () => {
    await usage({ code: "c1", ypChecks: 2, ypInputTokens: 19_000, inputNew: 500 });
    await usage({
      code: "q1",
      module: "quiz",
      hour: "2026-07-04T10:00:00Z",
      ypChecks: 1,
      ypInputTokens: 9_500,
    });
    await usage({ code: "c1", hour: "2026-07-03T13:00:00Z", ypChecks: 9, ypInputTokens: 99_000 }); // outside 24h
    expect(await getYouthProtectionUsage({ range: "24h", now: NOW })).toEqual({
      checks: 3,
      inputTokens: 28_500,
    });
  });

  it("is zero for a window without checks", async () => {
    expect(await getYouthProtectionUsage({ range: "7d", now: NOW })).toEqual({
      checks: 0,
      inputTokens: 0,
    });
  });
});
