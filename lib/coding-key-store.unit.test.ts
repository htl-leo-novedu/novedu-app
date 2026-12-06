import { afterEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "@/tests/test-db";

// The key format stays real; a test can make the generator hand out a key that is
// already taken, to drive the re-mint branch against the real unique index.
const keys = vi.hoisted(() => ({
  next: [] as string[],
  onGenerate: undefined as (() => void) | undefined,
}));
vi.mock("@/lib/coding-key", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/coding-key")>();
  return {
    ...actual,
    generateCodingKey: () => {
      keys.onGenerate?.();
      return keys.next.shift() ?? actual.generateCodingKey();
    },
  };
});

import { generateCodingKey, KEY_PATTERN } from "@/lib/coding-key";
import {
  deleteCodingKeysForCodes,
  getOrCreateCodingKey,
  getStoredCodingKey,
  listCodingKeys,
  listOwnKeyDates,
  lookupCodingKey,
} from "@/lib/coding-key-store";
import { getDb } from "@/lib/db";

const db = setupTestDb();

const CODE = "a1b2c3d4e5";
const USER = "oid-student-1";

afterEach(() => {
  keys.next = [];
  keys.onGenerate = undefined;
});

async function seedKey(code: string, userId: string, apiKey: string, createdAt: string) {
  await db.query(
    "INSERT INTO novedu_coding_keys (code, user_id, api_key, created_at) VALUES ($1, $2, $3, $4)",
    [code, userId, apiKey, createdAt],
  );
}

const keyCount = async () =>
  Number((await db.query("SELECT count(*) AS n FROM novedu_coding_keys"))[0]?.n);

/** Silences and returns the store's error log for one test. */
const errorLog = () => vi.spyOn(console, "error").mockImplementation(() => {});

describe("getOrCreateCodingKey", () => {
  it("mints and stores a fresh key on the first visit", async () => {
    const row = await getOrCreateCodingKey(CODE, USER);
    expect(row).toMatchObject({ code: CODE, userId: USER });
    expect(row?.apiKey).toMatch(KEY_PATTERN);
    expect(row?.createdAt).toBeInstanceOf(Date);
    await expect(getStoredCodingKey(CODE, USER)).resolves.toEqual({ status: "found", key: row });
  });

  it("returns the stored key on every revisit and stores nothing more", async () => {
    const first = await getOrCreateCodingKey(CODE, USER);
    await expect(getOrCreateCodingKey(CODE, USER)).resolves.toEqual(first);
    await expect(getOrCreateCodingKey(CODE, USER)).resolves.toEqual(first);
    expect(await keyCount()).toBe(1);
  });

  it("keeps one key per (code, user): another user or code gets its own", async () => {
    const own = await getOrCreateCodingKey(CODE, USER);
    const otherUser = await getOrCreateCodingKey(CODE, "oid-student-2");
    const otherCode = await getOrCreateCodingKey("f6g7h8j9k0", USER);
    expect(new Set([own?.apiKey, otherUser?.apiKey, otherCode?.apiKey]).size).toBe(3);
  });

  it("hands back the winner's key when two first visits race", async () => {
    // Both reads see nothing; the second INSERT hits the pair's primary key and
    // re-reads the winner's row.
    const [a, b] = await Promise.all([
      getOrCreateCodingKey(CODE, USER),
      getOrCreateCodingKey(CODE, USER),
    ]);
    expect(a?.apiKey).toBe(b?.apiKey);
    expect(await keyCount()).toBe(1);
  });

  it("re-mints when the minted key value is already taken", async () => {
    const taken = generateCodingKey();
    await seedKey("f6g7h8j9k0", "oid-student-2", taken, "2026-08-20T09:00:00Z");
    keys.next = [taken];

    const row = await getOrCreateCodingKey(CODE, USER);
    expect(row?.apiKey).toMatch(KEY_PATTERN);
    expect(row?.apiKey).not.toBe(taken);
    expect(await keyCount()).toBe(2);
  });

  it("gives up after the attempt cap instead of looping forever", async () => {
    const log = errorLog();
    const taken = generateCodingKey();
    await seedKey("f6g7h8j9k0", "oid-student-2", taken, "2026-08-20T09:00:00Z");
    keys.next = Array.from({ length: 20 }, () => taken);

    await expect(getOrCreateCodingKey(CODE, USER)).resolves.toBeNull();
    // Ten attempts drew ten keys from the generator; the rest are untouched.
    expect(keys.next).toHaveLength(10);
    expect(log).toHaveBeenCalled();
  });

  it("returns null and logs no key value when the insert fails for another reason", async () => {
    const log = errorLog();
    const key = generateCodingKey();
    keys.next = [key];
    // The read succeeded; the server is gone by the time the INSERT runs.
    keys.onGenerate = () => db.breakConnection();
    await expect(getOrCreateCodingKey(CODE, USER)).resolves.toBeNull();
    expect(log.mock.calls.flat().join(" ")).not.toContain(key);
  });

  it("returns null instead of throwing when the database is unreachable", async () => {
    errorLog();
    db.breakConnection();
    await expect(getOrCreateCodingKey(CODE, USER)).resolves.toBeNull();
  });
});

describe("getStoredCodingKey", () => {
  it("returns the user's own row, never another user's key for the code", async () => {
    await seedKey(CODE, "oid-student-2", generateCodingKey(), "2026-08-19T09:00:00Z");
    const own = await getOrCreateCodingKey(CODE, USER);
    await expect(getStoredCodingKey(CODE, USER)).resolves.toEqual({ status: "found", key: own });
  });

  it("reports 'none' and mints nothing when the user holds no key", async () => {
    await expect(getStoredCodingKey(CODE, USER)).resolves.toEqual({ status: "none" });
    // The whole point of the read-only path: viewing a code attributes nothing.
    expect(await keyCount()).toBe(0);
  });

  it("keeps a database failure distinct from 'none' so the caller can say so", async () => {
    errorLog();
    db.breakConnection();
    await expect(getStoredCodingKey(CODE, USER)).resolves.toEqual({ status: "error" });
  });
});

describe("lookupCodingKey", () => {
  // The predicate is the authentication: the lookup maps a bearer to the
  // (code, userId) the coding routes then trust (docs/coding.md).
  it("resolves a key to the pair it was issued for, among several keys", async () => {
    const mine = generateCodingKey();
    await seedKey("f6g7h8j9k0", "oid-student-2", generateCodingKey(), "2026-08-19T09:00:00Z");
    await seedKey(CODE, USER, mine, "2026-08-20T09:00:00Z");
    await seedKey(CODE, "oid-student-3", generateCodingKey(), "2026-08-21T09:00:00Z");
    await expect(lookupCodingKey(mine)).resolves.toEqual({
      status: "found",
      code: CODE,
      userId: USER,
    });
  });

  it("misses on an unknown (but well-formed) key", async () => {
    await seedKey(CODE, USER, generateCodingKey(), "2026-08-20T09:00:00Z");
    await expect(lookupCodingKey(generateCodingKey())).resolves.toEqual({ status: "miss" });
  });

  // The proxy's fast path: junk bearers, an activity code among them, never reach
  // SQL. With the connection broken, a round-trip would answer "error".
  it.each(["", "a1b2c3d4e5", "nvk-", `nvk-${"a".repeat(41)}`, `NVK-${"a".repeat(40)}`])(
    "misses on the malformed key %j without a database round-trip",
    async (key) => {
      db.breakConnection();
      await expect(lookupCodingKey(key)).resolves.toEqual({ status: "miss" });
    },
  );

  it("reports an error (NOT a miss) when the database is down, without the key in the log", async () => {
    const log = errorLog();
    db.breakConnection();
    const key = generateCodingKey();
    // The route turns this into its retryable 503, not the permanent-sounding 401.
    await expect(lookupCodingKey(key)).resolves.toEqual({ status: "error" });
    expect(log.mock.calls.flat().join(" ")).not.toContain(key);
  });
});

describe("listCodingKeys", () => {
  it("lists the code's holders newest first, with the display name or null", async () => {
    await db.query(
      `INSERT INTO novedu_user (id, name, email, email_verified, created_at, updated_at)
       VALUES ($1, 'Alex Muster', 'alex@example.test', true, now(), now())`,
      [USER],
    );
    await seedKey(CODE, USER, generateCodingKey(), "2026-08-19T09:00:00Z");
    // A user with no `novedu_user` row yet: the page falls back to the id.
    await seedKey(CODE, "oid-student-2", generateCodingKey(), "2026-08-20T09:00:00Z");
    await seedKey("f6g7h8j9k0", "oid-student-3", generateCodingKey(), "2026-08-21T09:00:00Z");

    await expect(listCodingKeys(CODE)).resolves.toEqual([
      {
        userId: "oid-student-2",
        displayName: null,
        createdAt: new Date("2026-08-20T09:00:00Z"),
      },
      { userId: USER, displayName: "Alex Muster", createdAt: new Date("2026-08-19T09:00:00Z") },
    ]);
  });

  it("returns an empty list instead of throwing when the database is down", async () => {
    errorLog();
    db.breakConnection();
    await expect(listCodingKeys(CODE)).resolves.toEqual([]);
  });
});

describe("listOwnKeyDates", () => {
  it("returns the Vienna-local issue dates of the user's own keys, oldest first", async () => {
    // 23:30 UTC on New Year's Eve is already the first in Vienna.
    await seedKey("f6g7h8j9k0", USER, generateCodingKey(), "2026-12-31T23:30:00Z");
    await seedKey(CODE, USER, generateCodingKey(), "2026-08-20T09:00:00Z");
    await seedKey(CODE, "oid-student-2", generateCodingKey(), "2026-09-01T09:00:00Z");
    await expect(listOwnKeyDates(USER)).resolves.toEqual(["2026-08-20", "2027-01-01"]);
  });
});

describe("deleteCodingKeysForCodes", () => {
  it("drops the selected codes' keys and keeps the rest", async () => {
    await seedKey("aaaaaaaaaa", USER, generateCodingKey(), "2026-08-20T09:00:00Z");
    await seedKey("bbbbbbbbbb", USER, generateCodingKey(), "2026-08-20T09:00:00Z");
    await seedKey("cccccccccc", USER, generateCodingKey(), "2026-08-20T09:00:00Z");
    await deleteCodingKeysForCodes(getDb(), ["aaaaaaaaaa", "bbbbbbbbbb"]);
    expect(await db.query("SELECT code FROM novedu_coding_keys")).toEqual([{ code: "cccccccccc" }]);
  });

  it("joins the caller's transaction: a rollback keeps the keys", async () => {
    await seedKey("aaaaaaaaaa", USER, generateCodingKey(), "2026-08-20T09:00:00Z");
    await expect(
      getDb().transaction(async (tx) => {
        await deleteCodingKeysForCodes(tx, ["aaaaaaaaaa"]);
        throw new Error("a later step of the bulk delete failed");
      }),
    ).rejects.toThrow("a later step");
    expect(await keyCount()).toBe(1);
  });
});
