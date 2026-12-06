import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import { loadStudentFacts, loadStudentUsage } from "@/lib/student-facts-store";

const db = setupTestDb();

type Bucket = Partial<{
  user_messages: number;
  quiz_answers: number;
  writing_saves: number;
  coding_requests: number;
  board_drawings: number;
  output_tokens: number;
}>;

/** One hourly usage bucket of `userId`, at a UTC hour. */
async function bucket(userId: string, hour: string, counts: Bucket) {
  const columns = Object.keys(counts);
  await db.query(
    `INSERT INTO novedu_usage_by_user (user_id, hour${columns.map((c) => `, ${c}`).join("")})
     VALUES ($1, $2${columns.map((_, i) => `, $${i + 3}`).join("")})`,
    [userId, hour, ...Object.values(counts)],
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("loadStudentUsage", () => {
  it("sums the user's buckets per Vienna-local day, oldest first", async () => {
    // 23:00 UTC on 24 Oct is already 25 Oct in Vienna (summer time, UTC+2).
    await bucket("u1", "2026-10-24T23:00:00Z", { user_messages: 2, coding_requests: 3 });
    await bucket("u1", "2026-10-25T08:00:00Z", { quiz_answers: 5, board_drawings: 4 });
    await bucket("u1", "2026-10-23T08:00:00Z", { writing_saves: 1 });
    // Another student's activity never counts.
    await bucket("u2", "2026-10-25T09:00:00Z", { user_messages: 9 });

    await expect(loadStudentUsage("u1")).resolves.toEqual([
      {
        date: "2026-10-23",
        activeHours: 1,
        userMessages: 0,
        quizAnswers: 0,
        writingSaves: 1,
        codingRequests: 0,
        codingHours: 0,
        boardDrawings: 0,
      },
      {
        date: "2026-10-25",
        activeHours: 2,
        userMessages: 2,
        quizAnswers: 5,
        writingSaves: 0,
        codingRequests: 3,
        codingHours: 1,
        boardDrawings: 4,
      },
    ]);
  });

  it("leaves out token-only hours and days", async () => {
    await bucket("u1", "2026-10-20T08:00:00Z", { output_tokens: 500 });
    await bucket("u1", "2026-10-21T08:00:00Z", { output_tokens: 500 });
    await bucket("u1", "2026-10-21T09:00:00Z", { user_messages: 1 });
    expect(await loadStudentUsage("u1")).toEqual([
      expect.objectContaining({ date: "2026-10-21", activeHours: 1 }),
    ]);
  });

  it("counts the two UTC hours sharing local 02:00 on the autumn clock change as one coding hour", async () => {
    // 25 Oct 2026: 00:00 and 01:00 UTC are both 02:xx in Vienna.
    await bucket("u1", "2026-10-25T00:00:00Z", { coding_requests: 1 });
    await bucket("u1", "2026-10-25T01:00:00Z", { coding_requests: 1 });
    expect(await loadStudentUsage("u1")).toEqual([
      expect.objectContaining({ date: "2026-10-25", activeHours: 2, codingHours: 1 }),
    ]);
  });

  it("fails as undefined, without the raw error, when the database is down", async () => {
    db.breakConnection();
    await expect(loadStudentUsage("user-secret-id")).resolves.toBeUndefined();
    expect(recordError).toHaveBeenCalledWith(expect.any(Error), {
      store: "student-facts-store",
      op: "load usage",
      sqlState: "none",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("user-secret-id");
  });
});

describe("loadStudentFacts", () => {
  it("loads every fact group for the user, never another user's rows", async () => {
    for (const user of ["u1", "u2"]) {
      await bucket(user, "2026-10-25T08:00:00Z", { user_messages: 1 });
      await db.query(
        "INSERT INTO novedu_coding_keys (code, user_id, api_key, created_at) VALUES ('c1', $1, $2, '2026-09-01T08:00:00Z')",
        [user, `nvk-${user}`],
      );
      await db.query(
        `INSERT INTO novedu_quiz_results (id, user_id, code, correct, partial, incorrect, unanswered, total, finished_at)
         VALUES ('r1', $1, 'q1', 1, 0, 0, 0, 1, '2026-09-03T08:00:00Z')`,
        [user],
      );
    }
    // The user's own reports: resolved ones count, by Vienna date, oldest first; open ones do not.
    await db.query(
      `INSERT INTO novedu_reports (id, kind, code, user_id, reaction, created_at, resolved_at, resolved_by)
       VALUES ('p1', 'chat', 'c1', 'u1', 'bad', now(), '2026-09-09T08:00:00Z', 't1'),
              ('p2', 'chat', 'c1', 'u1', 'bad', now(), '2026-09-01T22:30:00Z', 't1'),
              ('p3', 'chat', 'c1', 'u1', 'bad', now(), NULL, NULL),
              ('p4', 'chat', 'c1', 'u2', 'bad', now(), '2026-09-05T08:00:00Z', 't1')`,
    );
    const facts = await loadStudentFacts("u1");
    expect(facts.usage).toHaveLength(1);
    expect(facts.keys).toEqual(["2026-09-01"]);
    expect(facts.quiz).toEqual([expect.objectContaining({ id: "r1", finishedOn: "2026-09-03" })]);
    expect(facts.reports).toEqual(["2026-09-02", "2026-09-09"]);
  });

  it("fails each group on its own: a failed group is undefined, never zeros", async () => {
    db.breakConnection();
    await expect(loadStudentFacts("u1")).resolves.toEqual({
      usage: undefined,
      keys: undefined,
      quiz: undefined,
      reports: undefined,
    });
  });
});
