import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedCode, seedMessage, seedThread } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import { loadTeacherFacts } from "@/lib/teacher-facts-store";

const db = setupTestDb();

const TEACHER = "t1";
const NOW = new Date("2026-10-04T17:30:00Z");

async function bucket(code: string, hour: string, counts: Record<string, number>) {
  const columns = Object.keys(counts);
  await db.query(
    `INSERT INTO novedu_usage_by_code (code, hour, module${columns.map((c) => `, ${c}`).join("")})
     VALUES ($1, $2, 'tutor'${columns.map((_, i) => `, $${i + 3}`).join("")})`,
    [code, hour, ...Object.values(counts)],
  );
}

const chat = (threadId: string, code: string, userId: string, at: string) =>
  db.query(
    "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, $2, $3, $4)",
    [threadId, code, userId, at],
  );

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listTeacherCodes (via loadTeacherFacts)", () => {
  it("lists only the teacher's own codes and drops an unknown module", async () => {
    await seedCode({ code: "C1", module: "quiz", createdBy: TEACHER, note: "n" });
    await seedCode({ code: "C2", module: "legacy", createdBy: TEACHER });
    await seedCode({ code: "X1", createdBy: "t2" });
    const facts = await loadTeacherFacts(TEACHER, NOW);
    expect(facts.codes).toEqual([
      {
        code: "C1",
        module: "quiz",
        note: "n",
        validFrom: null,
        validUntil: null,
        createdAt: new Date("2026-09-01T08:00:00Z"),
      },
    ]);
  });
});

describe("usage group", () => {
  it("sums per code and Vienna day; outside school hours is a weekend or local < 08:00 / ≥ 17:00", async () => {
    await seedCode({ code: "C1", createdBy: TEACHER });
    await seedCode({ code: "X1", createdBy: "t2" });
    // Thursday 1 Oct, Vienna is UTC+2: 06:00Z = 08:00 local (inside), 15:00Z = 17:00 (outside).
    await bucket("C1", "2026-10-01T06:00:00Z", {
      user_messages: 2,
      quiz_answers: 4,
      input_tokens_new: 100,
      input_tokens_cached: 50,
      output_tokens: 70,
    });
    await bucket("C1", "2026-10-01T15:00:00Z", { quiz_answers: 3 });
    // Saturday 3 Oct, mid-morning: outside.
    await bucket("C1", "2026-10-03T08:00:00Z", { writing_saves: 1, coding_requests: 1 });
    await bucket("X1", "2026-10-01T08:00:00Z", { user_messages: 99 });

    const facts = await loadTeacherFacts(TEACHER, NOW);
    expect(facts.usage).toEqual([
      {
        code: "C1",
        date: "2026-10-01",
        interactions: 9,
        outsideSchool: 3,
        quizAnswers: 7,
        inputTokens: 150,
        outputTokens: 70,
      },
      {
        code: "C1",
        date: "2026-10-03",
        interactions: 2,
        outsideSchool: 2,
        quizAnswers: 0,
        inputTokens: 0,
        outputTokens: 0,
      },
    ]);
  });
});

describe("conversations group", () => {
  it("counts the teacher's threads with a user message since local midnight 30 days back", async () => {
    await seedCode({ code: "C1", createdBy: TEACHER });
    await seedCode({ code: "X1", createdBy: "t2" });
    // The window starts 2026-09-05 00:00 Vienna = 2026-09-04T22:00Z.
    const threads: [string, string, string, "user" | "assistant"][] = [
      ["t-in", "C1", "2026-09-04T22:00:00Z", "user"],
      ["t-before", "C1", "2026-09-04T21:59:00Z", "user"],
      ["t-bot", "C1", "2026-10-01T08:00:00Z", "assistant"],
      ["t-other", "X1", "2026-10-01T08:00:00Z", "user"],
    ];
    for (const [id, code, at, role] of threads) {
      await seedThread({ id, resourceId: code });
      await seedMessage({ id: `m-${id}`, threadId: id, role, createdAt: at });
    }
    expect((await loadTeacherFacts(TEACHER, NOW)).conversations).toBe(1);
  });
});

describe("students group", () => {
  it("counts identified students per code and overall, never the teacher, never an anonymous chat", async () => {
    await seedCode({ code: "TUT", createdBy: TEACHER, anonymous: false });
    await seedCode({ code: "ANON", createdBy: TEACHER, anonymous: true });
    await seedCode({ code: "COD", module: "coding", createdBy: TEACHER, anonymous: true });
    await seedCode({ code: "WRI", module: "writing", createdBy: TEACHER, anonymous: false });
    await seedCode({ code: "X1", createdBy: "t2", anonymous: false });

    // 23:30Z on 2 Sep is already 3 Sep in Vienna.
    await chat("th-1", "TUT", "s1", "2026-09-02T10:00:00Z");
    await chat("th-2", "TUT", "s2", "2026-09-02T23:30:00Z");
    await chat("th-3", "TUT", "s1", "2026-09-05T10:00:00Z");
    await chat("th-4", "TUT", TEACHER, "2026-09-01T10:00:00Z");
    await chat("th-5", "ANON", "s4", "2026-09-01T10:00:00Z");
    await chat("th-6", "X1", "s9", "2026-09-01T10:00:00Z");
    // Coding keys count on an anonymous code: the key itself names its holder.
    await db.query(
      "INSERT INTO novedu_coding_keys (code, user_id, api_key, created_at) VALUES ('COD', 's3', 'nvk-1', '2026-09-04T08:00:00Z')",
    );
    await db.query(
      "INSERT INTO novedu_writing_submissions (code, user_id, text, text_updated_at) VALUES ('WRI', 's1', 'x', '2026-09-06T08:00:00Z')",
    );

    const { students } = await loadTeacherFacts(TEACHER, NOW);
    expect(students?.total).toBe(3);
    expect(students?.perCode).toEqual(
      expect.arrayContaining([
        { code: "TUT", count: 2, firstSeen: ["2026-09-02", "2026-09-03"] },
        { code: "COD", count: 1, firstSeen: ["2026-09-04"] },
        { code: "WRI", count: 1, firstSeen: ["2026-09-06"] },
      ]),
    );
    expect(students?.perCode).toHaveLength(3);
  });

  it("is zero students on an empty database", async () => {
    expect((await loadTeacherFacts(TEACHER, NOW)).students).toEqual({ total: 0, perCode: [] });
  });
});

describe("loadTeacherFacts", () => {
  it("loads the reports and files groups of the owning stores", async () => {
    await seedCode({ code: "C1", createdBy: TEACHER });
    await seedCode({ code: "X1", createdBy: "t2" });
    await db.query(
      `INSERT INTO novedu_reports (id, kind, code, user_id, reaction, created_at, resolved_at, resolved_by)
       VALUES ('r1', 'chat', 'C1', 's1', 'bad', now(), NULL, NULL),
              ('r2', 'chat', 'X1', 's1', 'bad', now(), '2026-09-10T08:00:00Z', $1)`,
      [TEACHER],
    );
    await db.query(
      `INSERT INTO novedu_files (id, name, kind, content, created_by, valid_from, valid_until)
       VALUES ('f1', 'a.yaml', 'tutor', 'x', $1, '2026-09-01T08:00:00Z', '2026-09-02T08:00:00Z'),
              ('f2', 'a.yaml', 'tutor', 'y', $1, '2026-09-02T08:00:00Z', NULL)`,
      [TEACHER],
    );
    const facts = await loadTeacherFacts(TEACHER, NOW);
    expect(facts.reports).toEqual({
      open: [{ code: "C1", open: 1 }],
      resolved: 1,
      resolvedOn: ["2026-09-10"],
    });
    expect(facts.files).toEqual({ most: 2 });
  });

  it("fails each group on its own with a fixed message, never the raw error", async () => {
    db.breakConnection();
    await expect(loadTeacherFacts("teacher-secret-id", NOW)).resolves.toEqual({
      codes: undefined,
      usage: undefined,
      conversations: undefined,
      students: undefined,
      reports: undefined,
      files: undefined,
    });
    expect(recordError.mock.calls.map(([error]) => (error as Error).message).sort()).toEqual([
      "file-store: load writer versions failed",
      "report-store: load teacher reports failed",
      "teacher-facts-store: count conversations failed",
      "teacher-facts-store: list codes failed",
      "teacher-facts-store: load students failed",
      "teacher-facts-store: load usage failed",
    ]);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("teacher-secret-id");
  });
});
