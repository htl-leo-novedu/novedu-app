import { describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import {
  getSubmission,
  listSavers,
  saveSubmission,
  writersOfTeacherStatement,
} from "@/lib/writing-store";
import { seedCode, seedMessage, seedThread, seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

const CODE = "a1b2c3d4e5";

async function seedSubmission(userId: string, at: string, code = CODE) {
  await db.query(
    "INSERT INTO novedu_writing_submissions (code, user_id, text, text_updated_at) VALUES ($1, $2, 'text', $3)",
    [code, userId, at],
  );
}

/** One attributed writing chat of `userId` under CODE, with or without a user turn. */
async function seedChat(threadId: string, userId: string, withUserTurn: boolean) {
  await seedThread({ id: threadId, resourceId: CODE });
  await db.query(
    "INSERT INTO novedu_user_chats (thread_id, code, user_id, created_at) VALUES ($1, $2, $3, now())",
    [threadId, CODE, userId],
  );
  await seedMessage({ id: `${threadId}-a`, threadId, role: "assistant" });
  if (withUserTurn) await seedMessage({ id: `${threadId}-u`, threadId, role: "user" });
}

describe("saveSubmission / getSubmission", () => {
  it("stores the first save and overwrites it on the next (one row, no history)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-01T08:00:00Z"));
    await saveSubmission({ code: CODE, userId: "student-1", text: "first" });
    vi.setSystemTime(new Date("2026-07-01T09:00:00Z"));
    await saveSubmission({ code: CODE, userId: "student-1", text: "second" });
    vi.useRealTimers();

    await expect(getSubmission(CODE, "student-1")).resolves.toEqual({
      code: CODE,
      userId: "student-1",
      text: "second",
      textUpdatedAt: new Date("2026-07-01T09:00:00Z"),
    });
    expect(await db.query("SELECT 1 FROM novedu_writing_submissions")).toHaveLength(1);
  });

  it("keeps one text per (code, student)", async () => {
    await saveSubmission({ code: CODE, userId: "student-1", text: "mine" });
    await saveSubmission({ code: CODE, userId: "student-2", text: "theirs" });
    await expect(getSubmission(CODE, "student-1")).resolves.toMatchObject({ text: "mine" });
    await expect(getSubmission("f6g7h8j9k0", "student-1")).resolves.toBeNull();
  });

  it("propagates a database error (the caller must not show a save as successful)", async () => {
    db.breakConnection();
    await expect(saveSubmission({ code: CODE, userId: "student-1", text: "x" })).rejects.toThrow();
  });

  it("reads null instead of throwing when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.breakConnection();
    await expect(getSubmission(CODE, "student-1")).resolves.toBeNull();
  });
});

describe("listSavers", () => {
  it("lists the code's savers newest first, with name and conversation count", async () => {
    await seedUser("student-1", { name: "Ada Lovelace" });
    await seedSubmission("student-1", "2026-07-01T08:00:00Z");
    // No `novedu_user` row yet: the caller falls back to the raw id.
    await seedSubmission("student-2", "2026-07-02T08:00:00Z");
    await seedSubmission("student-3", "2026-07-03T08:00:00Z", "f6g7h8j9k0");
    // Two chats with a user turn count; one without a user turn does not, nor does
    // another student's chat.
    await seedChat("t1", "student-1", true);
    await seedChat("t2", "student-1", true);
    await seedChat("t3", "student-1", false);
    await seedChat("t4", "student-2", true);

    await expect(listSavers(CODE)).resolves.toEqual([
      {
        userId: "student-2",
        displayName: null,
        textUpdatedAt: new Date("2026-07-02T08:00:00Z"),
        conversationCount: 1,
      },
      {
        userId: "student-1",
        displayName: "Ada Lovelace",
        textUpdatedAt: new Date("2026-07-01T08:00:00Z"),
        conversationCount: 2,
      },
    ]);
  });

  it("searches the id and the display name, case-insensitively", async () => {
    await seedUser("student-1", { name: "Ada Lovelace" });
    await seedSubmission("student-1", "2026-07-01T08:00:00Z");
    await seedSubmission("student-2", "2026-07-02T08:00:00Z");
    const ids = async (search: string) => (await listSavers(CODE, { search })).map((s) => s.userId);
    expect(await ids("lovelace")).toEqual(["student-1"]);
    expect(await ids("STUDENT-2")).toEqual(["student-2"]);
    expect(await ids("100%")).toEqual([]);
  });

  it("returns an empty list instead of throwing when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.breakConnection();
    await expect(listSavers(CODE)).resolves.toEqual([]);
  });
});

describe("writersOfTeacherStatement", () => {
  it("lists the saves on the teacher's own, non-anonymous codes", async () => {
    await seedCode({ code: CODE, createdBy: "teacher-1", anonymous: false });
    await seedCode({ code: "anon000001", createdBy: "teacher-1", anonymous: true });
    await seedCode({ code: "other00001", createdBy: "teacher-2", anonymous: false });
    await seedSubmission("student-1", "2026-07-01T08:00:00Z");
    await seedSubmission("student-1", "2026-07-01T08:00:00Z", "anon000001");
    await seedSubmission("student-1", "2026-07-01T08:00:00Z", "other00001");
    const res = await getDb().execute<{ user_id: string; code: string; at: unknown }>(
      writersOfTeacherStatement("teacher-1"),
    );
    expect(res.rows).toEqual([{ user_id: "student-1", code: CODE, at: expect.anything() }]);
  });
});
