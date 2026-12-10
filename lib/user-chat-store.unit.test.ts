import { beforeEach, describe, expect, it, vi } from "vitest";
import { seedCode } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

// The activity YAML is the only thing mocked: whether a chat is attributed is
// decided by its `anonymous` flag, read server-side.
const mocks = vi.hoisted(() => ({
  loadAndBuildTutorPrompt: vi.fn(),
  loadQuiz: vi.fn(),
}));
vi.mock("@/lib/tutors", () => ({
  loadAndBuildTutorPrompt: mocks.loadAndBuildTutorPrompt,
}));
vi.mock("@/lib/prompt-fragments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/prompt-fragments")>()),
  defaultFetcher: vi.fn(),
}));
vi.mock("@/lib/quiz-fetch", () => ({ loadQuiz: mocks.loadQuiz }));

import { getDb } from "@/lib/db";
import {
  chattersOfTeacherStatement,
  recordUserChat,
  resetUserChatDedupeCacheForTests,
} from "@/lib/user-chat-store";

const db = setupTestDb();

const CODE = "a1b2c3d4e5";
const THREAD = "0f8fad5b-d9cb-469f-a165-70867728950e";
const USER = "student-sub-1";
const FILE_URL = "https://example.com/tutor.yaml";

const links = () => db.query("SELECT thread_id, code, user_id FROM novedu_user_chats");
const attributed = () =>
  mocks.loadAndBuildTutorPrompt.mockResolvedValue({ ok: true, anonymous: false });

beforeEach(() => {
  resetUserChatDedupeCacheForTests();
  // Default tutor/quiz: anonymous (the YAML default), so nothing may be stored.
  mocks.loadAndBuildTutorPrompt.mockResolvedValue({ ok: true, anonymous: true });
  mocks.loadQuiz.mockResolvedValue({ ok: true, quiz: { anonymous: true } });
});

describe("recordUserChat: anonymous gate (tutor)", () => {
  it("stores NOTHING for an anonymous tutor (the default)", async () => {
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor");
    expect(await links()).toEqual([]);
  });

  it("stores the user↔chat link when the tutor opts out (anonymous: false)", async () => {
    attributed();
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor");
    expect(await links()).toEqual([{ thread_id: THREAD, code: CODE, user_id: USER }]);
  });

  it("stays anonymous when the tutor YAML cannot be loaded (privacy-safe default)", async () => {
    mocks.loadAndBuildTutorPrompt.mockResolvedValue({ ok: false, errors: [], warnings: [] });
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor");
    expect(await links()).toEqual([]);
  });

  it("does NOT cache a failed YAML load: attribution recovers on the next call", async () => {
    mocks.loadAndBuildTutorPrompt.mockResolvedValueOnce({ ok: false, errors: [], warnings: [] });
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor"); // transient failure, no row
    attributed();
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor"); // host recovered
    expect(await links()).toHaveLength(1);
  });

  it("does NOT cache a throwing YAML load either", async () => {
    mocks.loadAndBuildTutorPrompt.mockRejectedValueOnce(new Error("ECONNRESET"));
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor"); // never throws
    attributed();
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor");
    expect(await links()).toHaveLength(1);
  });
});

describe("recordUserChat: anonymous gate (quiz)", () => {
  it("reads the live anonymous flag via loadQuiz; stores nothing when anonymous", async () => {
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "quiz");
    expect(mocks.loadQuiz).toHaveBeenCalledWith(FILE_URL);
    expect(mocks.loadAndBuildTutorPrompt).not.toHaveBeenCalled();
    expect(await links()).toEqual([]);
  });

  it("stores the link when the quiz opts out", async () => {
    mocks.loadQuiz.mockResolvedValue({ ok: true, quiz: { anonymous: false } });
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "quiz");
    expect(await links()).toEqual([{ thread_id: THREAD, code: CODE, user_id: USER }]);
  });
});

describe("recordUserChat: dedupe & robustness", () => {
  it("fetches the YAML only once per thread, for a stored and an anonymous decision alike", async () => {
    attributed();
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor");
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor");
    const other = "1f8fad5b-d9cb-469f-a165-70867728950e";
    mocks.loadAndBuildTutorPrompt.mockResolvedValue({ ok: true, anonymous: true });
    await recordUserChat(CODE, other, USER, FILE_URL, "tutor");
    await recordUserChat(CODE, other, USER, FILE_URL, "tutor");
    expect(mocks.loadAndBuildTutorPrompt).toHaveBeenCalledTimes(2);
    expect(await links()).toHaveLength(1);
  });

  it("rejects malformed thread ids without touching YAML or database", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    attributed();
    await recordUserChat(CODE, "../../etc/passwd", USER, FILE_URL, "tutor");
    expect(mocks.loadAndBuildTutorPrompt).not.toHaveBeenCalled();
    expect(await links()).toEqual([]);
  });

  it("an existing row is a silent success (a concurrent request stored it first)", async () => {
    attributed();
    await db.query(
      "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, $2, $3, now())",
      [THREAD, CODE, USER],
    );
    await expect(recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor")).resolves.toBeUndefined();
    expect(await links()).toHaveLength(1);
  });

  it("retries after a transient database error (decision not cached)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    attributed();
    db.breakConnection();
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor"); // fails, never throws
    await db.restoreConnection();
    await recordUserChat(CODE, THREAD, USER, FILE_URL, "tutor"); // retried
    expect(await links()).toHaveLength(1);
  });
});

describe("chattersOfTeacherStatement", () => {
  it("lists the attributed chats on the teacher's own, non-anonymous codes", async () => {
    await seedCode({ code: "own0000001", createdBy: "teacher-1", anonymous: false });
    await seedCode({ code: "anon000001", createdBy: "teacher-1", anonymous: true });
    await seedCode({ code: "other00001", createdBy: "teacher-2", anonymous: false });
    for (const [thread, code] of [
      ["t1", "own0000001"],
      ["t2", "anon000001"],
      ["t3", "other00001"],
    ]) {
      await db.query(
        "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, $2, 'student-1', '2026-09-02T10:00:00Z')",
        [thread, code],
      );
    }
    const res = await getDb().execute<{ user_id: string; code: string; at: unknown }>(
      chattersOfTeacherStatement("teacher-1"),
    );
    expect(res.rows).toEqual([{ user_id: "student-1", code: "own0000001", at: expect.anything() }]);
  });
});
