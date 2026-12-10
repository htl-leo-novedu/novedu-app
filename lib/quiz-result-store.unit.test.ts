import { beforeEach, describe, expect, it, vi } from "vitest";
import { RETAINED_NEWEST } from "@/lib/achievements/quiz";
import { getDb } from "@/lib/db";
import { seedCode } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import {
  countOwnQuizResults,
  deleteOwnQuizResults,
  deleteResultsForCode,
  listOwnQuizResults,
  saveQuizResult,
} from "@/lib/quiz-result-store";
import { getUserSettings } from "@/lib/user-settings-store";

// The saved-results store on the in-memory database. Locks never contend here
// (one connection): the save/delete races are the @live-db suite's job
// (e2e/quiz-results.live.spec.ts).

const db = setupTestDb();

const CODE = "a1b2c3d4e5";
const RESULT = {
  id: "0f8fad5b-d9cb-469f-a165-70867728950e",
  code: CODE,
  correct: 3,
  partial: 1,
  incorrect: 0,
  unanswered: 1,
  total: 5,
};

const ids = async (userId: string, code = CODE) =>
  (
    await db.query("SELECT id FROM novedu_quiz_results WHERE user_id = $1 AND code = $2", [
      userId,
      code,
    ])
  ).map((r) => r.id);

/** `n` attempts of `userId` on `code`, a minute apart from `start`, ids `<prefix>-<i>`. */
async function seedAttempts(
  userId: string,
  n: number,
  opts: { code?: string; prefix?: string; correct?: number } = {},
) {
  await db.query(
    `INSERT INTO novedu_quiz_results (id, user_id, code, correct, partial, incorrect, unanswered, total, finished_at)
     SELECT $1 || '-' || i, $2, $3, $4, 0, 0, 0, 5, '2026-09-01T08:00:00Z'::timestamptz + i * interval '1 minute'
     FROM generate_series(1, $5::int) AS i`,
    [opts.prefix ?? "old", userId, opts.code ?? CODE, opts.correct ?? 1, n],
  );
}

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await seedCode({ code: CODE, module: "quiz", note: "Fractions" });
});

describe("saveQuizResult", () => {
  it("this-time: saves the attempt, whatever the setting says; a repeated id is a no-op", async () => {
    await expect(saveQuizResult("u1", RESULT, "this-time")).resolves.toBe("saved");
    await expect(saveQuizResult("u1", RESULT, "this-time")).resolves.toBe("saved");
    expect(await ids("u1")).toEqual([RESULT.id]);
    await expect(getUserSettings("u1")).resolves.toMatchObject({ saveQuizResults: false });
  });

  it("writes nothing when the code is gone", async () => {
    await expect(
      saveQuizResult("u1", { ...RESULT, code: "gone000000" }, "this-time"),
    ).resolves.toBe("code-gone");
    expect(await ids("u1", "gone000000")).toEqual([]);
  });

  it("always: turns the setting on together with the save", async () => {
    await expect(saveQuizResult("u1", RESULT, "always")).resolves.toBe("saved");
    await expect(getUserSettings("u1")).resolves.toMatchObject({ saveQuizResults: true });
    expect(await ids("u1")).toHaveLength(1);
  });

  it("automatic: saves only while the setting is on", async () => {
    await expect(saveQuizResult("u1", RESULT, "automatic")).resolves.toBe("not-saved");
    expect(await ids("u1")).toEqual([]);
    await saveQuizResult("u1", { ...RESULT, id: "first" }, "always");
    await expect(saveQuizResult("u1", RESULT, "automatic")).resolves.toBe("saved");
    expect(await ids("u1")).toHaveLength(2);
  });

  it(`keeps the newest ${RETAINED_NEWEST} plus the best attempt, per user and code`, async () => {
    // The oldest attempt is the best (5 of 5); the rest score 1 of 5.
    await seedAttempts("u1", 1, { prefix: "best", correct: 5 });
    await seedAttempts("u1", RETAINED_NEWEST);
    // Another user's and another code's rows are never pruned.
    await seedAttempts("u2", RETAINED_NEWEST + 5);
    await seedCode({ code: "other00001", module: "quiz" });
    await seedAttempts("u1", RETAINED_NEWEST + 5, { code: "other00001", prefix: "oc" });

    await saveQuizResult("u1", RESULT, "this-time");
    const kept = await ids("u1");
    expect(kept).toHaveLength(RETAINED_NEWEST + 1);
    expect(kept).toEqual(expect.arrayContaining(["best-1", RESULT.id, "old-2"]));
    expect(kept).not.toContain("old-1");
    expect(await ids("u2")).toHaveLength(RETAINED_NEWEST + 5);
    expect(await ids("u1", "other00001")).toHaveLength(RETAINED_NEWEST + 5);
  });

  it("scores partial answers as half and ties to the newest when picking the best", async () => {
    // 2·2+1 / 2·5 = 0.5 vs 2·2+2 / 2·5 = 0.6: the second wins, though older than the third (0.6, newer).
    await db.query(
      `INSERT INTO novedu_quiz_results (id, user_id, code, correct, partial, incorrect, unanswered, total, finished_at)
       VALUES ('a', 'u1', $1, 2, 1, 0, 2, 5, '2026-08-01T08:00:00Z'),
              ('b', 'u1', $1, 2, 2, 0, 1, 5, '2026-08-02T08:00:00Z'),
              ('c', 'u1', $1, 3, 0, 0, 2, 5, '2026-08-03T08:00:00Z')`,
      [CODE],
    );
    await seedAttempts("u1", RETAINED_NEWEST);
    await saveQuizResult("u1", { ...RESULT, correct: 0, partial: 0, incorrect: 5 }, "this-time");
    expect(await ids("u1")).toContain("c");
    expect(await ids("u1")).not.toContain("a");
    expect(await ids("u1")).not.toContain("b");
  });

  it("rolls the setting back when the insert fails", async () => {
    // An over-long attempt id fails the insert AFTER `always` turned the setting on.
    await expect(saveQuizResult("u1", { ...RESULT, id: "x".repeat(37) }, "always")).resolves.toBe(
      undefined,
    );
    await expect(getUserSettings("u1")).resolves.toMatchObject({ saveQuizResults: false });
    expect(recordError).toHaveBeenCalledWith(expect.any(Error), {
      store: "quiz-result-store",
      op: "save result",
      sqlState: "22001",
    });
  });
});

describe("own results", () => {
  it("lists only the user's rows with the code's note, window and Vienna date", async () => {
    await seedCode({
      code: "closed0001",
      module: "quiz",
      validUntil: new Date("2026-01-01T00:00:00Z"),
    });
    await db.query(
      `INSERT INTO novedu_quiz_results (id, user_id, code, correct, partial, incorrect, unanswered, total, finished_at)
       VALUES ('r1', 'u1', $1, 4, 0, 1, 0, 5, '2026-09-01T22:30:00Z'),
              ('r2', 'u1', 'closed0001', 1, 0, 0, 0, 1, '2026-09-02T08:00:00Z'),
              ('r3', 'u1', 'deleted001', 0, 0, 1, 0, 1, '2026-09-03T08:00:00Z'),
              ('r4', 'u2', $1, 5, 0, 0, 0, 5, '2026-09-01T08:00:00Z')`,
      [CODE],
    );
    const rows = await listOwnQuizResults("u1");
    expect(rows).toEqual([
      {
        id: "r1",
        code: CODE,
        correct: 4,
        partial: 0,
        incorrect: 1,
        unanswered: 0,
        total: 5,
        finishedAt: new Date("2026-09-01T22:30:00Z"),
        // Already the 2nd in Vienna.
        finishedOn: "2026-09-02",
        note: "Fractions",
        open: true,
      },
      expect.objectContaining({ id: "r2", note: "", open: false }),
      // The code was deleted after the save: no note, not open.
      expect.objectContaining({ id: "r3", note: "", open: false }),
    ]);
    await expect(countOwnQuizResults("u1")).resolves.toBe(3);
    await expect(countOwnQuizResults("nobody")).resolves.toBe(0);
  });

  it("deletes only the user's rows and returns how many, creating the settings row it locks", async () => {
    await seedAttempts("u1", 3);
    await seedAttempts("u2", 2);
    await expect(deleteOwnQuizResults("u1")).resolves.toBe(3);
    expect(await ids("u1")).toEqual([]);
    expect(await ids("u2")).toHaveLength(2);
    expect(await db.query("SELECT user_id, save_quiz_results FROM novedu_user_settings")).toEqual([
      { user_id: "u1", save_quiz_results: false },
    ]);
  });

  it("the code-delete helper drops every user's rows of the code and throws on a failure", async () => {
    await seedCode({ code: "other00001", module: "quiz" });
    await seedAttempts("u1", 2);
    await seedAttempts("u2", 2);
    await seedAttempts("u1", 1, { code: "other00001", prefix: "oc" });
    await deleteResultsForCode(getDb(), CODE);
    expect(await db.query("SELECT code FROM novedu_quiz_results")).toEqual([
      { code: "other00001" },
    ]);
    db.breakConnection();
    await expect(deleteResultsForCode(getDb(), CODE)).rejects.toThrow();
  });
});

describe("failures never throw and never pass the raw error on", () => {
  const cases: [string, () => Promise<unknown>][] = [
    ["save result", () => saveQuizResult("user-secret-id", RESULT, "this-time")],
    ["list own results", () => listOwnQuizResults("user-secret-id")],
    ["count own results", () => countOwnQuizResults("user-secret-id")],
    ["delete own results", () => deleteOwnQuizResults("user-secret-id")],
  ];

  it.each(cases)("%s", async (op, call) => {
    db.breakConnection();
    await expect(call()).resolves.toBeUndefined();
    expect(recordError).toHaveBeenCalledTimes(1);
    const [error, attributes] = recordError.mock.calls[0] ?? [];
    expect((error as Error).message).toBe(`quiz-result-store: ${op} failed`);
    expect((error as Error).cause).toBeUndefined();
    expect(attributes).toEqual({ store: "quiz-result-store", op, sqlState: "none" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("user-secret-id");
  });
});
