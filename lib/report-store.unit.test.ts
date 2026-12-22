import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { seedCode, seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import {
  countChatReports,
  countQuizReports,
  countRecentProblemReports,
  deleteReports,
  getReportById,
  getReportRecipient,
  hasRecentReport,
  insertChatReport,
  insertProblemReport,
  insertQuizReport,
  listOwnResolvedReportDates,
  listReports,
  loadTeacherReports,
  PROBLEM_RETENTION_DAYS,
  setReportsResolved,
} from "@/lib/report-store";

// The teacher-facing reads (`loadTeacherReports`) run, but for the retention, in the
// teacher facts test (lib/teacher-facts-store.unit.test.ts).

const db = setupTestDb();

const THREAD = "0b6f0c1e-1111-4222-8333-444455556666";

const chatReport = (overrides: Partial<Parameters<typeof insertChatReport>[0]> = {}) =>
  insertChatReport({
    code: "C1",
    userId: "s1",
    threadId: THREAD,
    reaction: "bad",
    description: "It made things up",
    ...overrides,
  });

const quizReport = (overrides: Partial<Parameters<typeof insertQuizReport>[0]> = {}) =>
  insertQuizReport({
    code: "Q1",
    userId: "s1",
    questionId: "q-1",
    questionText: "What is 2+2?",
    answerText: "4",
    feedbackText: "Wrong",
    verdict: "incorrect",
    hadImages: true,
    reaction: "omg",
    description: "",
    ...overrides,
  });

/** A report row at a fixed time, for ordering tests. */
async function seedReport(
  id: string,
  opts: { reaction?: string; at: string; resolved?: string; userId?: string; code?: string },
) {
  await db.query(
    `INSERT INTO novedu_reports (id, kind, code, user_id, reaction, description, created_at, thread_id, resolved_at, resolved_by)
     VALUES ($1, 'chat', $2, $3, $4, '', $5, $6, $7, $8)`,
    [
      id,
      opts.code ?? "C1",
      opts.userId ?? "s1",
      opts.reaction ?? "bad",
      opts.at,
      THREAD,
      opts.resolved ?? null,
      opts.resolved ? "t1" : null,
    ],
  );
}

const ids = (result: { rows: { id: string }[] } | undefined) => result?.rows.map((r) => r.id);

beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  await seedCode({ code: "C1", createdBy: "t1", note: "Linked lists" });
  await seedCode({ code: "Q1", module: "quiz", createdBy: "t2" });
});

describe("the mail to the teacher", () => {
  it("counts AI answer reports together and technical problems on their own", async () => {
    await expect(hasRecentReport("C1", "chat")).resolves.toBe(false);
    await chatReport();
    await expect(hasRecentReport("C1", "chat")).resolves.toBe(true);
    await expect(hasRecentReport("C1", "quiz-answer")).resolves.toBe(true);
    await expect(hasRecentReport("C1", "problem")).resolves.toBe(false);
    await expect(hasRecentReport("Q1", "chat")).resolves.toBe(false);

    await insertProblemReport({ code: "Q1", userId: "s1", duration: "1h", description: "" });
    await expect(hasRecentReport("Q1", "problem")).resolves.toBe(true);
    await expect(hasRecentReport("Q1", "chat")).resolves.toBe(false);
  });

  it("looks back one hour", async () => {
    const minutesAgo = (n: number) => new Date(Date.now() - n * 60_000).toISOString();
    await seedReport("old", { at: minutesAgo(61) });
    await expect(hasRecentReport("C1", "chat")).resolves.toBe(false);
    await seedReport("recent", { at: minutesAgo(59) });
    await expect(hasRecentReport("C1", "chat")).resolves.toBe(true);
  });

  it("goes to the teacher who created the code, and to nobody else", async () => {
    await expect(getReportRecipient("C1")).resolves.toBeUndefined();
    await seedUser("t1");
    await seedUser("t2");
    await expect(getReportRecipient("C1")).resolves.toEqual({
      email: "t1@example.test",
      note: "Linked lists",
      module: "tutor",
    });
    await expect(getReportRecipient("Q1")).resolves.toMatchObject({ email: "t2@example.test" });
    await expect(getReportRecipient("gone")).resolves.toBeUndefined();
  });
});

describe("insert and count", () => {
  it("stores a chat report without a snapshot and counts it per thread and reporter", async () => {
    await expect(chatReport()).resolves.toBe(true);
    await chatReport({ reaction: "good" });
    await chatReport({ userId: "s2" });
    await expect(countChatReports(THREAD, "s1")).resolves.toBe(2);
    await expect(countChatReports("other-thread", "s1")).resolves.toBe(0);
    const [row] = await db.query(
      "SELECT kind, thread_id, question_text, had_images, resolved_at FROM novedu_reports WHERE user_id = 's2'",
    );
    expect(row).toEqual({
      kind: "chat",
      thread_id: THREAD,
      question_text: null,
      had_images: false,
      resolved_at: null,
    });
  });

  it("stores a quiz report with its snapshot and counts it per code, reporter and question", async () => {
    await expect(quizReport()).resolves.toBe(true);
    await quizReport({ questionId: "q-2" });
    await expect(countQuizReports("Q1", "s1", "q-1")).resolves.toBe(1);
    await expect(countQuizReports("Q1", "s2", "q-1")).resolves.toBe(0);
    const [row] = await db.query(
      "SELECT question_text, answer_text, feedback_text, verdict, had_images FROM novedu_reports WHERE question_id = 'q-1'",
    );
    expect(row).toEqual({
      question_text: "What is 2+2?",
      answer_text: "4",
      feedback_text: "Wrong",
      verdict: "incorrect",
      had_images: true,
    });
  });
});

describe("listReports", () => {
  it("puts open urgent reports first, then newest first; a resolved urgent one loses its rank", async () => {
    await seedReport("r-old", { at: "2026-09-01T08:00:00Z" });
    await seedReport("r-new", { at: "2026-09-03T08:00:00Z" });
    await seedReport("r-urgent", { reaction: "holysh", at: "2026-08-01T08:00:00Z" });
    await seedReport("r-urgent-done", {
      reaction: "holysh",
      at: "2026-08-02T08:00:00Z",
      resolved: "2026-08-03T08:00:00Z",
    });
    expect(ids(await listReports({ status: "all" }))).toEqual([
      "r-urgent",
      "r-new",
      "r-old",
      "r-urgent-done",
    ]);
    expect(ids(await listReports({ status: "open" }))).toEqual(["r-urgent", "r-new", "r-old"]);
    expect(ids(await listReports({ status: "resolved" }))).toEqual(["r-urgent-done"]);
    expect(ids(await listReports({ status: "all", reaction: "holysh" }))).toEqual([
      "r-urgent",
      "r-urgent-done",
    ]);
  });

  it("maps the joined reporter name and code note, and pages in SQL", async () => {
    await seedUser("s1", { name: "Sam" });
    await seedReport("r1", { at: "2026-09-01T08:00:00Z" });
    await seedReport("r2", { at: "2026-09-02T08:00:00Z", code: "gone000000", userId: "s9" });
    const result = await listReports({ status: "all", paging: { page: 2, pageSize: 1 } });
    expect(result).toEqual({
      rows: [
        expect.objectContaining({
          id: "r1",
          kind: "chat",
          code: "C1",
          codeNote: "Linked lists",
          userId: "s1",
          displayName: "Sam",
          reaction: "bad",
          verdict: null,
          hadImages: false,
          resolvedAt: null,
        }),
      ],
      total: 2,
      page: 2,
      pageSize: 1,
    });
    // A deleted code and a reporter who never signed in leave the joins empty.
    expect((await listReports({ status: "all" }))?.rows[0]).toMatchObject({
      id: "r2",
      codeNote: null,
      displayName: null,
    });
  });

  it("searches description, reporter id and name, code and note; narrows to a teacher's codes", async () => {
    await seedUser("s2", { name: "Zoë Ärger" });
    await seedReport("r1", { at: "2026-09-01T08:00:00Z" });
    await db.query("UPDATE novedu_reports SET description = 'Says 50% off' WHERE id = 'r1'");
    await seedReport("r2", { at: "2026-09-02T08:00:00Z", userId: "s2", code: "Q1" });
    const search = async (term: string) => ids(await listReports({ status: "all", search: term }));
    expect(await search("50%")).toEqual(["r1"]);
    expect(await search("zoë")).toEqual(["r2"]);
    expect(await search("s2")).toEqual(["r2"]);
    expect(await search("LINKED")).toEqual(["r1"]);
    expect(await search("q1")).toEqual(["r2"]);
    expect(ids(await listReports({ status: "all", codeCreatedBy: "t2" }))).toEqual(["r2"]);
    // The COUNT runs over the same joins as the rows.
    expect(
      (await listReports({ status: "all", search: "zoë", paging: { page: 1, pageSize: 5 } }))
        ?.total,
    ).toBe(1);
  });

  it("sorts `status` open first, whatever the resolution times", async () => {
    await seedReport("r-done", { at: "2026-09-03T08:00:00Z", resolved: "2026-09-04T08:00:00Z" });
    await seedReport("r-open", { at: "2026-09-01T08:00:00Z" });
    expect(ids(await listReports({ status: "all", sort: { key: "status", dir: "asc" } }))).toEqual([
      "r-open",
      "r-done",
    ]);
  });

  it("surfaces only the reporter, never another student behind the reported thread", async () => {
    // The thread belongs to s-owner (novedu_user_chats); s1 reported it.
    await seedUser("s-owner", { name: "Owner Name" });
    await db.query(
      "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, 'C1', 's-owner', now())",
      [THREAD],
    );
    await seedReport("r1", { at: "2026-09-01T08:00:00Z" });
    const listed = JSON.stringify(await listReports({ status: "all" }));
    const single = JSON.stringify(await getReportById("r1"));
    for (const text of [listed, single]) {
      expect(text).not.toContain("s-owner");
      expect(text).not.toContain("Owner Name");
    }
  });
});

describe("technical problems", () => {
  const problem = (overrides: Partial<Parameters<typeof insertProblemReport>[0]> = {}) =>
    insertProblemReport({
      code: "C1",
      userId: "s1",
      duration: "1h",
      description: "No response",
      ...overrides,
    });
  const daysAgo = (days: number) => new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  const seedProblem = (id: string, createdAt: Date, resolved = false) =>
    db.query(
      `INSERT INTO novedu_reports (id, kind, code, user_id, duration, created_at, resolved_at, resolved_by)
       VALUES ($1, 'problem', 'C1', 's1', '1d', $2, $3, $4)`,
      [id, createdAt, resolved ? createdAt : null, resolved ? "t1" : null],
    );

  it("stores the duration and no reaction, and lists it with the other reports", async () => {
    await expect(problem()).resolves.toBe(true);
    const listed = await listReports({ status: "open", codeCreatedBy: "t1" });
    expect(listed?.rows).toEqual([
      expect.objectContaining({
        kind: "problem",
        reaction: null,
        duration: "1h",
        description: "No response",
        codeNote: "Linked lists",
        threadId: null,
      }),
    ]);
    // A reaction filter leaves technical problems out.
    expect(ids(await listReports({ status: "all", reaction: "bad" }))).toEqual([]);
  });

  it("counts the reporter's problems on the code within 24 hours only", async () => {
    await problem();
    await problem({ userId: "s2" });
    await problem({ code: "Q1" });
    await seedProblem("yesterday", daysAgo(1.1));
    await expect(countRecentProblemReports("C1", "s1")).resolves.toBe(1);
  });

  it("the next problem deletes the expired ones, resolved or not, and no other kind", async () => {
    await seedProblem("old-open", daysAgo(PROBLEM_RETENTION_DAYS + 1));
    await seedProblem("old-resolved", daysAgo(PROBLEM_RETENTION_DAYS + 1), true);
    await seedProblem("kept", daysAgo(PROBLEM_RETENTION_DAYS - 1));
    await seedReport("old-chat", { at: "2026-01-01T10:00:00Z" });
    await problem();
    const rows = await db.query(
      "SELECT id FROM novedu_reports WHERE duration IS DISTINCT FROM '1h'",
    );
    expect(rows.map((r) => r.id).sort()).toEqual(["kept", "old-chat"]);
  });

  it("an expired problem is in no teacher read before it is deleted", async () => {
    await seedProblem("old", daysAgo(PROBLEM_RETENTION_DAYS + 1));
    await seedReport("old-chat", { at: "2026-01-01T10:00:00Z" });
    expect(ids(await listReports({ status: "all" }))).toEqual(["old-chat"]);
    await expect(getReportById("old")).resolves.toBeNull();
    expect((await loadTeacherReports("t1", 10))?.open).toEqual([{ code: "C1", open: 1 }]);
  });
});

describe("getReportById", () => {
  it("is the mapped row, null for an unknown id", async () => {
    await quizReport();
    const id = (await db.query<{ id: string }>("SELECT id FROM novedu_reports"))[0]?.id;
    assert(id);
    await expect(getReportById(id)).resolves.toMatchObject({
      id,
      kind: "quiz-answer",
      questionText: "What is 2+2?",
      verdict: "incorrect",
      hadImages: true,
    });
    await expect(getReportById("00000000-0000-0000-0000-000000000000")).resolves.toBeNull();
  });
});

describe("setReportsResolved / deleteReports", () => {
  it("resolves only open reports, keeping an earlier resolver; reopening clears both columns", async () => {
    await seedReport("r-open", { at: "2026-09-01T08:00:00Z" });
    await seedReport("r-done", { at: "2026-09-01T08:00:00Z", resolved: "2026-09-02T08:00:00Z" });
    await seedReport("r-other", { at: "2026-09-01T08:00:00Z" });
    await expect(setReportsResolved(["r-open", "r-done"], true, "t9")).resolves.toBe(true);
    const state = () =>
      db.query(
        "SELECT id, resolved_by, resolved_at IS NOT NULL AS resolved FROM novedu_reports ORDER BY id",
      );
    expect(await state()).toEqual([
      { id: "r-done", resolved_by: "t1", resolved: true },
      { id: "r-open", resolved_by: "t9", resolved: true },
      { id: "r-other", resolved_by: null, resolved: false },
    ]);
    await setReportsResolved(["r-open", "r-done"], false, "t9");
    expect((await state()).every((r) => r.resolved_by === null && !r.resolved)).toBe(true);
  });

  it("deletes only the given ids", async () => {
    await seedReport("r1", { at: "2026-09-01T08:00:00Z" });
    await seedReport("r2", { at: "2026-09-01T08:00:00Z" });
    await expect(deleteReports(["r1", "ghost"])).resolves.toBe(true);
    expect(await db.query("SELECT id FROM novedu_reports")).toEqual([{ id: "r2" }]);
  });

  it("an empty id list needs no statement", async () => {
    db.breakConnection();
    await expect(setReportsResolved([], true, "t1")).resolves.toBe(true);
    await expect(deleteReports([])).resolves.toBe(true);
  });
});

describe("listOwnResolvedReportDates", () => {
  it("lists the Vienna dates of the reporter's resolved reports, oldest first", async () => {
    await seedReport("r1", { at: "2026-09-01T08:00:00Z", resolved: "2026-09-09T08:00:00Z" });
    await seedReport("r2", { at: "2026-09-01T08:00:00Z", resolved: "2026-09-01T22:30:00Z" });
    await seedReport("r3", { at: "2026-09-01T08:00:00Z" });
    await seedReport("r4", {
      at: "2026-09-01T08:00:00Z",
      resolved: "2026-09-05T08:00:00Z",
      userId: "s2",
    });
    await expect(listOwnResolvedReportDates("s1")).resolves.toEqual(["2026-09-02", "2026-09-09"]);
  });
});

describe("failures never throw", () => {
  it.each([
    ["insertChatReport", () => chatReport(), false],
    ["insertQuizReport", () => quizReport(), false],
    ["countChatReports", () => countChatReports(THREAD, "s1"), undefined],
    ["countQuizReports", () => countQuizReports("Q1", "s1", "q-1"), undefined],
    ["listReports", () => listReports({ status: "all" }), undefined],
    ["getReportById", () => getReportById("r1"), undefined],
    ["setReportsResolved", () => setReportsResolved(["r1"], true, "t1"), false],
    ["deleteReports", () => deleteReports(["r1"]), false],
  ] as const)("%s", async (_name, call, failed) => {
    db.breakConnection();
    await expect(call()).resolves.toBe(failed);
  });

  it("listOwnResolvedReportDates reports a fixed message without the user id", async () => {
    db.breakConnection();
    await expect(listOwnResolvedReportDates("user-secret-id")).resolves.toBeUndefined();
    expect(recordError).toHaveBeenCalledWith(expect.any(Error), {
      store: "report-store",
      op: "list own resolved dates",
      sqlState: "none",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("user-secret-id");
  });
});
