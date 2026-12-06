import { describe, expect, it, vi } from "vitest";
import {
  listRecentCodes,
  MAX_RECENT_CODES,
  recordRecentCode,
  removeRecentCode,
} from "@/lib/recent-code-store";
import { seedCode } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

const USER = "student-sub-1";

/** Ten-character codes `code000000`, `code000001`, … */
const codeNo = (i: number) => `code${String(i).padStart(6, "0")}`;

async function visitCode(userId: string, code: string, at: string) {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at));
  try {
    await recordRecentCode(userId, code);
  } finally {
    vi.useRealTimers();
  }
}

const recents = async (userId: string) =>
  (
    await db.query("SELECT code FROM novedu_recent_codes WHERE user_id = $1 ORDER BY code", [
      userId,
    ])
  ).map((r) => r.code);

describe("listRecentCodes", () => {
  it("lists the user's codes newest first, with the code's note and module", async () => {
    await seedCode({ code: codeNo(1), note: "My class", module: "quiz" });
    await seedCode({ code: codeNo(2), note: "" });
    await visitCode(USER, codeNo(1), "2026-09-01T08:00:00Z");
    await visitCode(USER, codeNo(2), "2026-09-02T08:00:00Z");
    await visitCode("someone-else", codeNo(1), "2026-09-03T08:00:00Z");

    await expect(listRecentCodes(USER)).resolves.toEqual([
      { code: codeNo(2), note: "", module: "tutor", lastUsed: new Date("2026-09-02T08:00:00Z") },
      {
        code: codeNo(1),
        note: "My class",
        module: "quiz",
        lastUsed: new Date("2026-09-01T08:00:00Z"),
      },
    ]);
  });

  it("drops a code whose row was deleted (inner join)", async () => {
    await seedCode({ code: codeNo(1) });
    await visitCode(USER, codeNo(1), "2026-09-01T08:00:00Z");
    await visitCode(USER, codeNo(2), "2026-09-02T08:00:00Z");
    expect((await listRecentCodes(USER)).map((r) => r.code)).toEqual([codeNo(1)]);
  });

  it("reads as an empty list instead of throwing when the database is down", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.breakConnection();
    await expect(listRecentCodes(USER)).resolves.toEqual([]);
  });
});

describe("recordRecentCode", () => {
  it("refreshes last_used when the code is used again, without a second row", async () => {
    await seedCode({ code: codeNo(1) });
    await visitCode(USER, codeNo(1), "2026-09-01T08:00:00Z");
    await visitCode(USER, codeNo(1), "2026-09-05T08:00:00Z");
    await expect(listRecentCodes(USER)).resolves.toEqual([
      expect.objectContaining({ code: codeNo(1), lastUsed: new Date("2026-09-05T08:00:00Z") }),
    ]);
  });

  it(`keeps only the user's newest ${MAX_RECENT_CODES}, and never touches another user's`, async () => {
    for (let i = 0; i <= MAX_RECENT_CODES + 1; i++) {
      await visitCode("someone-else", codeNo(i), `2026-08-01T08:${String(i).padStart(2, "0")}:00Z`);
    }
    for (let i = 0; i <= MAX_RECENT_CODES + 1; i++) {
      await visitCode(USER, codeNo(i), `2026-09-01T08:${String(i).padStart(2, "0")}:00Z`);
    }
    // The two oldest are pruned, for each user on their own.
    const newest = Array.from({ length: MAX_RECENT_CODES }, (_, i) => codeNo(i + 2));
    expect(await recents(USER)).toEqual(newest);
    expect(await recents("someone-else")).toEqual(newest);
  });

  it("never throws on database failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.breakConnection();
    await expect(recordRecentCode(USER, codeNo(1))).resolves.toBeUndefined();
  });
});

describe("removeRecentCode", () => {
  it("drops that one code for that one user", async () => {
    await visitCode(USER, codeNo(1), "2026-09-01T08:00:00Z");
    await visitCode(USER, codeNo(2), "2026-09-01T08:01:00Z");
    await visitCode("someone-else", codeNo(1), "2026-09-01T08:02:00Z");
    await removeRecentCode(USER, codeNo(1));
    expect(await recents(USER)).toEqual([codeNo(2)]);
    expect(await recents("someone-else")).toEqual([codeNo(1)]);
  });

  it("never throws on database failures", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.breakConnection();
    await expect(removeRecentCode(USER, codeNo(1))).resolves.toBeUndefined();
  });
});
