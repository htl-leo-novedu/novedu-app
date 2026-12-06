import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listOwnTutorThreads,
  loadThreadForChat,
  ownsTutorThread,
  TUTOR_HISTORY_LIMIT,
  threadLastMessageAt,
} from "@/lib/tutor-history-store";
import { seedMessage, seedThread } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

const CODE = "c0de000000";
const USER = "student-1";
const THREAD = "0b6f0c1e-1111-4222-8333-444455556666";

const envelope = (...parts: object[]) => JSON.stringify({ format: 2, parts });
const text = (t: string) => envelope({ type: "text", text: t });

/** A thread of `USER` under `code`, linked in novedu_user_chats unless `linked: false`. */
async function seedOwnThread(id: string, opts: { code?: string; linked?: boolean } = {}) {
  const code = opts.code ?? CODE;
  await seedThread({ id, resourceId: code });
  if (opts.linked !== false) {
    await db.query(
      "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, $2, $3, now())",
      [id, code, USER],
    );
  }
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("threadLastMessageAt", () => {
  it("is the newest message's time, only for a thread under that code", async () => {
    await seedThread({ id: THREAD, resourceId: CODE });
    await seedMessage({
      id: "m1",
      threadId: THREAD,
      role: "user",
      createdAt: "2026-10-09T11:00:00Z",
    });
    await seedMessage({
      id: "m2",
      threadId: THREAD,
      role: "assistant",
      createdAt: "2026-10-09T11:59:00Z",
    });
    expect(await threadLastMessageAt(CODE, THREAD)).toEqual(new Date("2026-10-09T11:59:00Z"));
    // The thread exists, but under another code: no time leaks across codes.
    expect(await threadLastMessageAt("other00001", THREAD)).toBeNull();
  });

  it("is null for a thread without messages", async () => {
    await seedThread({ id: THREAD, resourceId: CODE });
    expect(await threadLastMessageAt(CODE, THREAD)).toBeNull();
  });

  it("short-circuits a malformed thread id without a query", async () => {
    db.breakConnection();
    expect(await threadLastMessageAt(CODE, "not a uuid; drop")).toBeUndefined();
  });

  it("yields undefined on a database error, never throws", async () => {
    db.breakConnection();
    expect(await threadLastMessageAt(CODE, THREAD)).toBeUndefined();
  });
});

describe("loadThreadForChat", () => {
  it("maps the messages to AG-UI messages with their stored ids, oldest first", async () => {
    await seedThread({ id: THREAD, resourceId: CODE });
    await seedMessage({
      id: "a1",
      threadId: THREAD,
      role: "assistant",
      content: text("Hello"),
      createdAt: "2026-10-09T11:00:05Z",
    });
    await seedMessage({
      id: "u1",
      threadId: THREAD,
      role: "user",
      content: text("Hi"),
      createdAt: "2026-10-09T11:00:00Z",
    });
    expect(await loadThreadForChat(CODE, THREAD)).toEqual({
      messages: [
        { id: "u1", role: "user", content: "Hi" },
        { id: "a1", role: "assistant", content: "Hello" },
      ],
      lastMessageAt: new Date("2026-10-09T11:00:05Z"),
    });
  });

  it("is empty with a null timestamp for an unknown thread or another code's thread", async () => {
    await seedThread({ id: THREAD, resourceId: "other00001" });
    await seedMessage({ id: "u1", threadId: THREAD, role: "user" });
    expect(await loadThreadForChat(CODE, THREAD)).toEqual({ messages: [], lastMessageAt: null });
  });

  it("short-circuits a malformed thread id without a query", async () => {
    db.breakConnection();
    expect(await loadThreadForChat(CODE, "x".repeat(65))).toBeUndefined();
  });

  it("yields undefined on a database error, never throws", async () => {
    db.breakConnection();
    expect(await loadThreadForChat(CODE, THREAD)).toBeUndefined();
  });
});

describe("listOwnTutorThreads", () => {
  it("lists the student's own conversations under the code, newest activity first", async () => {
    await seedOwnThread("t-old");
    await seedMessage({
      id: "o1",
      threadId: "t-old",
      role: "user",
      content: text("  first   question "),
      createdAt: "2026-10-01T10:00:00Z",
    });
    await seedMessage({
      id: "o2",
      threadId: "t-old",
      role: "user",
      content: text("second"),
      createdAt: "2026-10-01T10:05:00Z",
    });
    await seedOwnThread("t-new");
    await seedMessage({
      id: "n1",
      threadId: "t-new",
      role: "user",
      content: envelope({ type: "file", data: "data:image/png;base64,AAAA" }),
      createdAt: "2026-10-02T10:00:00Z",
    });
    await seedMessage({
      id: "n2",
      threadId: "t-new",
      role: "assistant",
      content: text("Nice photo"),
      createdAt: "2026-10-02T10:01:00Z",
    });

    expect(await listOwnTutorThreads(USER, CODE)).toEqual({
      threads: [
        {
          threadId: "t-new",
          lastActivityAt: new Date("2026-10-02T10:01:00Z"),
          userMessageCount: 1,
          preview: { kind: "photo" },
        },
        {
          threadId: "t-old",
          lastActivityAt: new Date("2026-10-01T10:05:00Z"),
          userMessageCount: 2,
          preview: { kind: "text", text: "first question" },
        },
      ],
      more: false,
    });
  });

  it("leaves out other students', other codes', unlinked and user-turn-free threads", async () => {
    await seedThread({ id: "t-theirs", resourceId: CODE });
    await db.query(
      "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ('t-theirs', $1, 'student-2', now())",
      [CODE],
    );
    await seedMessage({ id: "x1", threadId: "t-theirs", role: "user" });
    await seedOwnThread("t-other-code", { code: "other00001" });
    await seedMessage({ id: "x2", threadId: "t-other-code", role: "user" });
    await seedOwnThread("t-unlinked", { linked: false });
    await seedMessage({ id: "x3", threadId: "t-unlinked", role: "user" });
    await seedOwnThread("t-silent");
    await seedMessage({ id: "x4", threadId: "t-silent", role: "assistant" });

    expect(await listOwnTutorThreads(USER, CODE)).toEqual({ threads: [], more: false });
  });

  it(`returns at most ${TUTOR_HISTORY_LIMIT} and flags \`more\` beyond that`, async () => {
    await db.query(
      `INSERT INTO mastra.mastra_threads (id, "resourceId", title, "createdAt", "updatedAt")
       SELECT 't-' || i, $1, '', now(), now() FROM generate_series(0, $2::int) AS i`,
      [CODE, TUTOR_HISTORY_LIMIT],
    );
    await db.query(
      `INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at)
       SELECT 't-' || i, $1, $2, now() FROM generate_series(0, $3::int) AS i`,
      [CODE, USER, TUTOR_HISTORY_LIMIT],
    );
    await db.query(
      `INSERT INTO mastra.mastra_messages (id, thread_id, content, role, type, "createdAt", "createdAtZ")
       SELECT 'm-' || i, 't-' || i, $1, 'user', 'v2', now(), now() FROM generate_series(0, $2::int) AS i`,
      [text("q"), TUTOR_HISTORY_LIMIT],
    );
    const result = await listOwnTutorThreads(USER, CODE);
    expect(result?.threads).toHaveLength(TUTOR_HISTORY_LIMIT);
    expect(result?.more).toBe(true);
  });

  it("yields undefined on a database error, never throws", async () => {
    db.breakConnection();
    expect(await listOwnTutorThreads(USER, CODE)).toBeUndefined();
  });
});

describe("ownsTutorThread", () => {
  it("is true only when thread, code and user all match", async () => {
    await seedOwnThread(THREAD);
    expect(await ownsTutorThread(USER, CODE, THREAD)).toBe(true);
    expect(await ownsTutorThread("student-2", CODE, THREAD)).toBe(false);
    expect(await ownsTutorThread(USER, "other00001", THREAD)).toBe(false);
    expect(await ownsTutorThread(USER, CODE, "0b6f0c1e-0000-4222-8333-444455556666")).toBe(false);
  });

  it("is false for a malformed thread id without a query", async () => {
    db.breakConnection();
    expect(await ownsTutorThread(USER, CODE, "a b")).toBe(false);
  });

  it("yields undefined on a database error, never throws", async () => {
    db.breakConnection();
    expect(await ownsTutorThread(USER, CODE, THREAD)).toBeUndefined();
  });
});
