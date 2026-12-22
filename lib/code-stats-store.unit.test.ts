import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedCode, seedMessage, seedThread, seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

// The stats and delete store on the in-memory database. The conversations are
// deleted through Mastra's own Postgres store on the same pool, so a delete
// really removes threads and messages; only the switch that makes Mastra's
// storage unavailable is fake. The conversion of stored rows to chat messages itself is
// lib/chat-history.unit.test.ts's.

const mastraState = vi.hoisted(() => ({ storage: "real" as "real" | "none" | "failing" }));

vi.mock("@/app/mastra", async () => {
  const { PostgresStore } = await import("@mastra/pg");
  const { getPool } = await import("@/lib/db/pool");
  const failing = {
    getStore: async () => ({ listThreads: () => Promise.reject(new Error("down")) }),
  };
  return {
    mastra: {
      getStorage: () =>
        mastraState.storage === "none"
          ? undefined
          : mastraState.storage === "failing"
            ? failing
            : new PostgresStore({ id: "test", pool: getPool(), schemaName: "mastra" }),
    },
  };
});

import {
  deleteCodesAndData,
  getCodeStats,
  getConversationMessages,
  getInteractionCounts,
  listStudentConversations,
} from "@/lib/code-stats-store";

const db = setupTestDb();

const CODE = "aaaaaaaaaa";
const T1 = "0b6f0c1e-1111-4222-8333-000000000001";
const T2 = "0b6f0c1e-1111-4222-8333-000000000002";
const T3 = "0b6f0c1e-1111-4222-8333-000000000003";

const text = (t: string) => JSON.stringify({ format: 2, parts: [{ type: "text", text: t }] });

/** A thread under `code` with one message per `[role, at]`, linked to `userId` if given. */
async function conversation(
  id: string,
  messages: ["user" | "assistant", string][],
  opts: { code?: string; userId?: string } = {},
) {
  const code = opts.code ?? CODE;
  await seedThread({ id, resourceId: code });
  for (const [i, [role, at]] of messages.entries())
    await seedMessage({ id: `${id}-m${i}`, threadId: id, role, createdAt: at });
  if (opts.userId)
    await db.query(
      "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, $2, $3, now())",
      [id, code, opts.userId],
    );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  mastraState.storage = "real";
});

describe("getInteractionCounts", () => {
  it("counts threads with a user message per code; no codes needs no query", async () => {
    await conversation(T1, [["user", "2026-09-01T08:00:00Z"]]);
    await conversation(T2, [["assistant", "2026-09-01T08:00:00Z"]]);
    await conversation(T3, [["user", "2026-09-01T08:00:00Z"]], { code: "bbbbbbbbbb" });
    await expect(getInteractionCounts([CODE, "bbbbbbbbbb", "cccccccccc"])).resolves.toEqual(
      new Map([
        [CODE, 1],
        ["bbbbbbbbbb", 1],
      ]),
    );
    db.breakConnection();
    await expect(getInteractionCounts([])).resolves.toEqual(new Map());
    await expect(getInteractionCounts([CODE])).resolves.toBeUndefined();
  });
});

describe("getCodeStats", () => {
  beforeEach(async () => {
    await seedUser("s1", { name: "Sam" });
    await conversation(
      T1,
      [
        ["user", "2026-09-01T08:00:00Z"],
        ["assistant", "2026-09-01T08:01:00Z"],
        ["user", "2026-09-01T08:02:00Z"],
      ],
      { userId: "s1" },
    );
    await conversation(T2, [["user", "2026-09-02T08:00:00Z"]], { userId: "s1" });
    // Linked to a user who never signed in to the web app: an id, no name.
    await conversation(T3, [["user", "2026-08-01T08:00:00Z"]], { userId: "s2" });
    // No user turn: not a conversation.
    await conversation("t-silent", [["assistant", "2026-09-03T08:00:00Z"]]);
    await conversation("t-other", [["user", "2026-09-03T08:00:00Z"]], { code: "bbbbbbbbbb" });
  });

  it("lists conversations newest first with the student behind each (non-anonymous)", async () => {
    await expect(getCodeStats(CODE, false)).resolves.toEqual({
      conversations: 3,
      studentCount: 2,
      interactions: [
        {
          threadId: T2,
          firstAt: new Date("2026-09-02T08:00:00Z"),
          lastAt: new Date("2026-09-02T08:00:00Z"),
          userMessageCount: 1,
          userId: "s1",
          userName: "Sam",
        },
        {
          threadId: T1,
          firstAt: new Date("2026-09-01T08:00:00Z"),
          lastAt: new Date("2026-09-01T08:02:00Z"),
          userMessageCount: 2,
          userId: "s1",
          userName: "Sam",
        },
        expect.objectContaining({ threadId: T3, userId: "s2", userName: null }),
      ],
    });
  });

  it("redacts every student for an anonymous code", async () => {
    const stats = await getCodeStats(CODE, true);
    expect(stats?.studentCount).toBe(0);
    expect(stats?.interactions.every((i) => i.userId === null && i.userName === null)).toBe(true);
  });

  it("is zeroes for an unused code and undefined on a failure", async () => {
    await expect(getCodeStats("cccccccccc", false)).resolves.toEqual({
      conversations: 0,
      studentCount: 0,
      interactions: [],
    });
    db.breakConnection();
    await expect(getCodeStats(CODE, false)).resolves.toBeUndefined();
  });

  it("lists one student's conversations under the code", async () => {
    await expect(listStudentConversations(CODE, "s1")).resolves.toEqual([
      expect.objectContaining({ threadId: T2, userMessageCount: 1 }),
      expect.objectContaining({ threadId: T1, userMessageCount: 2 }),
    ]);
    await expect(listStudentConversations("bbbbbbbbbb", "s1")).resolves.toEqual([]);
    db.breakConnection();
    await expect(listStudentConversations(CODE, "s1")).resolves.toBeUndefined();
  });
});

describe("getConversationMessages", () => {
  it("returns the code's thread oldest first, skipping unreadable and non-chat rows, replays collapsed", async () => {
    await seedThread({ id: T1, resourceId: CODE });
    const rows: [string, "user" | "assistant" | "system", string, string][] = [
      ["a", "user", text("hi"), "2026-09-01T08:00:00Z"],
      ["b", "assistant", text("hello"), "2026-09-01T08:00:01Z"],
      ["c", "system", text("prompt"), "2026-09-01T08:00:02Z"],
      ["d", "user", "not json{", "2026-09-01T08:00:03Z"],
      // A replayed run: the same turn again, then the new one.
      ["e", "user", text("hi"), "2026-09-01T08:00:04Z"],
      ["f", "assistant", text("hello"), "2026-09-01T08:00:05Z"],
      ["g", "user", text("q2"), "2026-09-01T08:00:06Z"],
      ["h", "assistant", text("ans2"), "2026-09-01T08:00:06Z"],
    ];
    for (const [id, role, content, createdAt] of [...rows].reverse())
      await seedMessage({ id, threadId: T1, role, content, createdAt });
    const messages = await getConversationMessages(CODE, T1);
    expect(
      messages?.map((m) => [m.role, ...m.parts.map((p) => (p.type === "text" ? p.text : p.type))]),
    ).toEqual([
      ["user", "hi"],
      ["assistant", "hello"],
      ["user", "q2"],
      ["assistant", "ans2"],
    ]);
    // Another code never reads this thread.
    await expect(getConversationMessages("bbbbbbbbbb", T1)).resolves.toEqual([]);
  });

  it("rejects a malformed thread id without a query, and is undefined on a failure", async () => {
    db.breakConnection();
    await expect(getConversationMessages(CODE, "bad id with spaces")).resolves.toEqual([]);
    await expect(getConversationMessages(CODE, T1)).resolves.toBeUndefined();
  });
});

describe("deleteCodesAndData", () => {
  /** Every app-owned row kind of `code`, plus a conversation, so a delete has something to remove. */
  async function seedEverything(code: string) {
    await seedCode({ code });
    const thread = `${code}-thread`;
    await conversation(thread, [["user", "2026-09-01T08:00:00Z"]], { code, userId: "s1" });
    await db.query(
      "INSERT INTO novedu_recent_codes (user_id, code, last_used) VALUES ('s1', $1, now())",
      [code],
    );
    await db.query(
      "INSERT INTO novedu_writing_submissions (code, user_id, text, text_updated_at) VALUES ($1, 's1', 'x', now())",
      [code],
    );
    await db.query(
      "INSERT INTO novedu_reports (id, kind, code, user_id, reaction, created_at) VALUES ($1, 'chat', $2, 's1', 'bad', now())",
      [`r-${code}`, code],
    );
    await db.query(
      `INSERT INTO novedu_quiz_results (id, user_id, code, correct, partial, incorrect, unanswered, total, finished_at)
       VALUES ($1, 's1', $2, 1, 0, 0, 0, 1, now())`,
      [`q-${code}`, code],
    );
    await db.query(
      `INSERT INTO novedu_moodle_targets (issuer, user_id, code, lineitem_url, arrived_at)
       VALUES ('https://moodle.example.org', 's1', $1, 'https://moodle.example.org/li/1', now())`,
      [code],
    );
    await db.query(
      "INSERT INTO novedu_coding_keys (code, user_id, api_key, created_at) VALUES ($1, 's1', $2, now())",
      [code, `nvk-${code}`],
    );
    await db.query(
      `INSERT INTO novedu_youth_protection_hits (id, created_at, code, surface, mode, outcome, rules, message)
       VALUES ($1, now(), $2, 'tutor', 'block', 'block', '{}', 'x')`,
      [`h-${code}`, code],
    );
  }

  const TABLES = [
    "novedu_codes",
    "novedu_user_chats",
    "novedu_recent_codes",
    "novedu_writing_submissions",
    "novedu_reports",
    "novedu_quiz_results",
    "novedu_moodle_targets",
    "novedu_coding_keys",
    "novedu_youth_protection_hits",
  ];

  /** Which codes still have rows, per table, Mastra's included. */
  async function remaining() {
    const result: Record<string, string[]> = {};
    for (const table of TABLES)
      result[table] = (await db.query(`SELECT code FROM ${table} ORDER BY code`)).map(
        (r) => r.code,
      );
    result.threads = (
      await db.query('SELECT "resourceId" AS code FROM mastra.mastra_threads ORDER BY 1')
    ).map((r) => r.code);
    result.messages = (await db.query("SELECT thread_id FROM mastra.mastra_messages")).map(
      (r) => r.thread_id,
    );
    return result;
  }

  it("removes the selected codes' conversations and every app row, leaving other codes alone", async () => {
    for (const code of ["aaaaaaaaaa", "bbbbbbbbbb", "keep000000"]) await seedEverything(code);
    await expect(deleteCodesAndData(["aaaaaaaaaa", "bbbbbbbbbb"])).resolves.toEqual({
      ok: true,
      deleted: 2,
    });
    const left = await remaining();
    for (const table of TABLES) expect(left[table], table).toEqual(["keep000000"]);
    expect(left.threads).toEqual(["keep000000"]);
    expect(left.messages).toEqual(["keep000000-thread"]);
  });

  it.each([
    ["storage is unavailable", "none"],
    ["listing threads fails", "failing"],
  ] as const)("reports failure but still deletes the rows when %s", async (_case, storage) => {
    await seedEverything(CODE);
    mastraState.storage = storage;
    await expect(deleteCodesAndData([CODE])).resolves.toEqual({ ok: false, deleted: 1 });
    const left = await remaining();
    for (const table of TABLES) expect(left[table], table).toEqual([]);
    expect(left.threads).toEqual([CODE]);
  });

  it("fails with nothing deleted when the database is down; an empty selection needs nothing", async () => {
    await expect(deleteCodesAndData([])).resolves.toEqual({ ok: true, deleted: 0 });
    mastraState.storage = "none";
    db.breakConnection();
    await expect(deleteCodesAndData([CODE])).resolves.toEqual({ ok: false, deleted: 0 });
  });
});
