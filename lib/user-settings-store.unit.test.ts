import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import { getUserSettings, updateUserSettings } from "@/lib/user-settings-store";

// The transaction helpers (saveQuizResultsInTransaction & co.) run through
// their only caller, lib/quiz-result-store.unit.test.ts.

const db = setupTestDb();

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("user settings", () => {
  it("a missing row reads as the defaults", async () => {
    await expect(getUserSettings("u1")).resolves.toEqual({
      saveQuizResults: false,
      newChat: false,
    });
  });

  it("each switch is its own column", async () => {
    await expect(updateUserSettings("u1", { newChat: true })).resolves.toBe(true);
    await expect(getUserSettings("u1")).resolves.toEqual({
      saveQuizResults: false,
      newChat: true,
    });
  });

  it("upserts the given fields, for the user only", async () => {
    await expect(updateUserSettings("u1", { saveQuizResults: true })).resolves.toBe(true);
    await expect(getUserSettings("u1")).resolves.toMatchObject({ saveQuizResults: true });
    await expect(updateUserSettings("u1", { saveQuizResults: false })).resolves.toBe(true);
    await expect(getUserSettings("u1")).resolves.toMatchObject({ saveQuizResults: false });
    expect(await db.query("SELECT user_id FROM novedu_user_settings")).toEqual([{ user_id: "u1" }]);
  });

  it("an empty patch needs no statement", async () => {
    db.breakConnection();
    await expect(updateUserSettings("u1", {})).resolves.toBe(true);
  });

  it.each([
    ["read settings", () => getUserSettings("user-secret-id"), undefined],
    [
      "update settings",
      () => updateUserSettings("user-secret-id", { saveQuizResults: true }),
      false,
    ],
  ] as const)("a failing %s is reported with a fixed message", async (op, call, failed) => {
    db.breakConnection();
    await expect(call()).resolves.toBe(failed);
    expect(recordError).toHaveBeenCalledWith(expect.any(Error), {
      store: "user-settings-store",
      op,
      sqlState: "none",
    });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("user-secret-id");
  });
});
