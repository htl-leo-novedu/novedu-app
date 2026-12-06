import { beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import {
  deleteTargetsForCode,
  findLinkState,
  getOwnLink,
  getOwnTarget,
  linkAndStoreTarget,
  markHandedIn,
  storeTarget,
  unlinkOwn,
} from "@/lib/moodle-store";

const db = setupTestDb();

const ISSUER = "https://moodle.example.org";
const OTHER_ISSUER = "https://moodle.other.example";
const TARGET = { code: "quiz-code1", lineitemUrl: `${ISSUER}/mod/lti/services.php/2/lineitems/5` };
const NOW = new Date("2026-11-14T10:00:00Z");

const targets = () =>
  db.query("SELECT issuer, user_id, code, lineitem_url, handed_in_at FROM novedu_moodle_targets");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("linkAndStoreTarget", () => {
  it("stores the link and the target together", async () => {
    await expect(linkAndStoreTarget(ISSUER, "u1", "m42", TARGET, NOW)).resolves.toBe("linked");
    await expect(getOwnLink(ISSUER, "u1")).resolves.toEqual({ moodleUserId: "m42", linkedAt: NOW });
    await expect(getOwnTarget(ISSUER, "u1", "quiz-code1")).resolves.toEqual({
      lineitemUrl: TARGET.lineitemUrl,
      handedInAt: null,
    });
  });

  it("answers either unique key as a mismatch, quietly, and stores no target", async () => {
    await linkAndStoreTarget(ISSUER, "u1", "m42", TARGET, NOW);
    // The same Novedu user, another Moodle account…
    await expect(
      linkAndStoreTarget(ISSUER, "u1", "m43", { ...TARGET, code: "quiz-code2" }),
    ).resolves.toBe("mismatch");
    // …and the same Moodle account, another Novedu user.
    await expect(linkAndStoreTarget(ISSUER, "u2", "m42", TARGET)).resolves.toBe("mismatch");
    expect(await targets()).toHaveLength(1);
    expect(recordError).not.toHaveBeenCalled();
  });

  it("links the same people independently on another Moodle site", async () => {
    await linkAndStoreTarget(ISSUER, "u1", "m42", TARGET, NOW);
    await expect(linkAndStoreTarget(OTHER_ISSUER, "u2", "m42", TARGET)).resolves.toBe("linked");
    await expect(getOwnLink(OTHER_ISSUER, "u1")).resolves.toBeNull();
  });

  it("reports any other failure with a fixed message", async () => {
    db.breakConnection();
    await expect(linkAndStoreTarget(ISSUER, "user-secret-id", "m42", TARGET)).resolves.toBe(
      "error",
    );
    expect(recordError).toHaveBeenCalledWith(expect.any(Error), {
      store: "moodle-store",
      op: "link",
      sqlState: "none",
    });
    expect(String(recordError.mock.calls[0]?.[0])).toBe("Error: moodle-store: link failed");
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("user-secret-id");
  });
});

describe("findLinkState", () => {
  it("reads both directions, only on the configured site", async () => {
    await linkAndStoreTarget(ISSUER, "u1", "m41", TARGET);
    await linkAndStoreTarget(ISSUER, "u2", "m42", TARGET);
    await linkAndStoreTarget(OTHER_ISSUER, "u3", "m43", TARGET);
    await expect(findLinkState(ISSUER, "u1", "m42")).resolves.toEqual({
      ownMoodleUserId: "m41",
      moodleUserOwner: "u2",
    });
    await expect(findLinkState(ISSUER, "u3", "m43")).resolves.toEqual({
      ownMoodleUserId: null,
      moodleUserOwner: null,
    });
  });
});

describe("storeTarget", () => {
  it("keeps handed_in_at for the same grade column and clears it for another", async () => {
    await storeTarget(ISSUER, "u1", TARGET);
    await markHandedIn(ISSUER, "u1", TARGET, NOW);
    await expect(storeTarget(ISSUER, "u1", TARGET)).resolves.toBe(true);
    expect(await getOwnTarget(ISSUER, "u1", "quiz-code1")).toMatchObject({ handedInAt: NOW });

    const moved = { ...TARGET, lineitemUrl: `${ISSUER}/mod/lti/services.php/2/lineitems/6` };
    await storeTarget(ISSUER, "u1", moved);
    await expect(getOwnTarget(ISSUER, "u1", "quiz-code1")).resolves.toEqual({
      lineitemUrl: moved.lineitemUrl,
      handedInAt: null,
    });
  });

  it("is false on a failure", async () => {
    db.breakConnection();
    await expect(storeTarget(ISSUER, "u1", TARGET)).resolves.toBe(false);
  });
});

describe("reads", () => {
  it("return null without a row, undefined on a failure", async () => {
    await storeTarget(OTHER_ISSUER, "u1", TARGET);
    await expect(getOwnLink(ISSUER, "u1")).resolves.toBeNull();
    await expect(getOwnTarget(ISSUER, "u1", "quiz-code1")).resolves.toBeNull();
    db.breakConnection();
    await expect(getOwnLink(ISSUER, "u1")).resolves.toBeUndefined();
    await expect(getOwnTarget(ISSUER, "u1", "quiz-code1")).resolves.toBeUndefined();
    await expect(findLinkState(ISSUER, "u1", "m42")).resolves.toBeUndefined();
  });
});

describe("markHandedIn", () => {
  it("only marks the target still pointing at that grade column, on that site", async () => {
    await storeTarget(ISSUER, "u1", TARGET);
    await storeTarget(OTHER_ISSUER, "u1", TARGET);
    await expect(markHandedIn(ISSUER, "u1", TARGET, NOW)).resolves.toBe(true);
    await expect(
      markHandedIn(ISSUER, "u1", { ...TARGET, lineitemUrl: "https://elsewhere" }, NOW),
    ).resolves.toBe(false);
    expect(
      await db.query("SELECT issuer, handed_in_at FROM novedu_moodle_targets ORDER BY issuer"),
    ).toEqual([
      { issuer: ISSUER, handed_in_at: NOW },
      { issuer: OTHER_ISSUER, handed_in_at: null },
    ]);
  });

  it("is false on a failure", async () => {
    db.breakConnection();
    await expect(markHandedIn(ISSUER, "u1", TARGET, NOW)).resolves.toBe(false);
  });
});

describe("unlinkOwn", () => {
  it("deletes the user's link and targets on this site only", async () => {
    await linkAndStoreTarget(ISSUER, "u1", "m42", TARGET);
    await storeTarget(ISSUER, "u1", { ...TARGET, code: "quiz-code2" });
    await linkAndStoreTarget(ISSUER, "u2", "m43", TARGET);
    await linkAndStoreTarget(OTHER_ISSUER, "u1", "m42", TARGET);

    await expect(unlinkOwn(ISSUER, "u1")).resolves.toBe(true);
    expect(await db.query("SELECT issuer, user_id FROM novedu_moodle_links ORDER BY 1, 2")).toEqual(
      [
        { issuer: ISSUER, user_id: "u2" },
        { issuer: OTHER_ISSUER, user_id: "u1" },
      ],
    );
    expect((await targets()).map((t) => [t.issuer, t.user_id])).toEqual(
      expect.arrayContaining([
        [ISSUER, "u2"],
        [OTHER_ISSUER, "u1"],
      ]),
    );
    expect(await targets()).toHaveLength(2);
  });

  it("is false on a failure", async () => {
    db.breakConnection();
    await expect(unlinkOwn(ISSUER, "u1")).resolves.toBe(false);
  });
});

describe("deleteTargetsForCode", () => {
  it("drops every target of the code, on every site, and throws on a failure", async () => {
    await storeTarget(ISSUER, "u1", TARGET);
    await storeTarget(OTHER_ISSUER, "u2", TARGET);
    await storeTarget(ISSUER, "u1", { ...TARGET, code: "quiz-code2" });
    await deleteTargetsForCode(getDb(), "quiz-code1");
    expect((await targets()).map((t) => t.code)).toEqual(["quiz-code2"]);

    db.breakConnection();
    await expect(deleteTargetsForCode(getDb(), "quiz-code1")).rejects.toThrow();
  });
});
