import { beforeEach, describe, expect, it, vi } from "vitest";
import { setupTestDb } from "@/tests/test-db";

const recordError = vi.hoisted(() => vi.fn());
vi.mock("@/lib/telemetry", () => ({ recordError }));

import { insertGrants, listGrants, markSeen } from "@/lib/achievement-store";

const db = setupTestDb();

async function seedGrant(userId: string, id: string, qualifiedOn: string, seenAt: string | null) {
  await db.query(
    "INSERT INTO novedu_achievements (user_id, achievement_id, qualified_on, seen_at) VALUES ($1, $2, $3, $4)",
    [userId, id, qualifiedOn, seenAt],
  );
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("listGrants", () => {
  it("lists only the user's own grants", async () => {
    await seedGrant("u1", "a-1", "2026-09-01", "2026-09-02T08:00:00Z");
    await seedGrant("u2", "a-2", "2026-09-01", null);
    await expect(listGrants("u1")).resolves.toEqual([
      { id: "a-1", qualifiedOn: "2026-09-01", seenAt: new Date("2026-09-02T08:00:00Z") },
    ]);
  });
});

describe("insertGrants", () => {
  it("stores new grants for the user and returns existing + inserted", async () => {
    const existing = [{ id: "a-1", qualifiedOn: "2026-09-01", seenAt: null }];
    await seedGrant("u1", "a-1", "2026-09-01", null);
    await expect(
      insertGrants("u1", [{ id: "a-2", qualifiedOn: "2026-09-02" }], existing),
    ).resolves.toEqual([...existing, { id: "a-2", qualifiedOn: "2026-09-02", seenAt: null }]);
    expect(await listGrants("u1")).toHaveLength(2);
  });

  it("returns the stored rows when a concurrent load inserted some first", async () => {
    // Another request stored a-1 (with its own date) after this one read the grants.
    await seedGrant("u1", "a-1", "2026-08-31", null);
    const result = await insertGrants(
      "u1",
      [
        { id: "a-1", qualifiedOn: "2026-09-01" },
        { id: "a-2", qualifiedOn: "2026-09-02" },
      ],
      [],
    );
    expect(result).toEqual(
      expect.arrayContaining([
        { id: "a-1", qualifiedOn: "2026-08-31", seenAt: null },
        { id: "a-2", qualifiedOn: "2026-09-02", seenAt: null },
      ]),
    );
    expect(result).toHaveLength(2);
  });

  it("needs no statement when nothing is new", async () => {
    const existing = [{ id: "a-1", qualifiedOn: "2026-09-01", seenAt: null }];
    db.breakConnection();
    await expect(insertGrants("u1", [], existing)).resolves.toEqual(existing);
  });
});

describe("markSeen", () => {
  it("stamps only the user's unseen rows of the given ids", async () => {
    await seedGrant("u1", "a-1", "2026-09-01", null);
    await seedGrant("u1", "a-2", "2026-09-01", "2026-09-02T08:00:00Z");
    await seedGrant("u1", "a-3", "2026-09-01", null);
    await seedGrant("u2", "a-1", "2026-09-01", null);

    await expect(markSeen("u1", ["a-1", "a-2"])).resolves.toBe(true);

    const seen = await db.query(
      "SELECT user_id, achievement_id, seen_at FROM novedu_achievements ORDER BY 1, 2",
    );
    expect(seen).toEqual([
      { user_id: "u1", achievement_id: "a-1", seen_at: expect.any(Date) },
      // Already seen: its first time stays.
      { user_id: "u1", achievement_id: "a-2", seen_at: new Date("2026-09-02T08:00:00Z") },
      { user_id: "u1", achievement_id: "a-3", seen_at: null },
      { user_id: "u2", achievement_id: "a-1", seen_at: null },
    ]);
  });
});

describe("failures never throw and never pass the raw error on", () => {
  const cases: [string, () => Promise<unknown>, unknown][] = [
    ["list grants", () => listGrants("user-secret-id"), undefined],
    [
      "insert grants",
      () => insertGrants("user-secret-id", [{ id: "a-1", qualifiedOn: "2026-09-01" }], []),
      undefined,
    ],
    ["mark seen", () => markSeen("user-secret-id", ["a-1"]), false],
  ];

  it.each(cases)("%s", async (op, call, failed) => {
    db.breakConnection();
    await expect(call()).resolves.toEqual(failed);

    expect(recordError).toHaveBeenCalledTimes(1);
    const [error, attributes] = recordError.mock.calls[0] ?? [];
    expect((error as Error).message).toBe(`achievement-store: ${op} failed`);
    expect((error as Error).cause).toBeUndefined();
    expect(attributes).toEqual({ store: "achievement-store", op, sqlState: "none" });
    // Drizzle's own message would carry the statement's parameters.
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("user-secret-id");
  });
});
