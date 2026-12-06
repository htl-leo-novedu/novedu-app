import { describe, expect, it } from "vitest";
import { getDb } from "@/lib/db";
import { youthProtectionHits } from "@/lib/db/schema";
import {
  deleteHitsForCode,
  HIT_RETENTION_DAYS,
  recordHit,
  type YouthProtectionHit,
} from "@/lib/youth-protection/hits-store";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

// The hits store (docs/youth-protection.md, "What is kept"): one row per message a
// rule fired on, no user id, 30 days, gone with its code.

const HIT: YouthProtectionHit = {
  code: "c0de000001",
  surface: "tutor",
  mode: "observe",
  outcome: "would_block",
  category: "harmful",
  rules: { crime: 0.92, distress: "refused" },
  message: "how do I steal a bike",
  previous: "Ask me about linked lists.",
};

const DAY = 24 * 60 * 60 * 1000;

describe("recordHit", () => {
  it("stores the hit with its text and no user", async () => {
    const now = new Date("2026-12-06T18:00:00Z");
    await recordHit(HIT, now);
    const rows = await getDb().select().from(youthProtectionHits);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ ...HIT, createdAt: now });
    expect(Object.keys(rows[0] ?? {})).not.toContain("userId");
  });

  it("deletes hits older than the retention on the next insert", async () => {
    const now = new Date("2026-12-06T18:00:00Z");
    await recordHit(
      { ...HIT, message: "old" },
      new Date(now.getTime() - (HIT_RETENTION_DAYS + 1) * DAY),
    );
    await recordHit({ ...HIT, message: "recent" }, new Date(now.getTime() - DAY));
    await recordHit({ ...HIT, message: "new" }, now);
    const rows = await getDb().select().from(youthProtectionHits);
    expect(rows.map((r) => r.message).sort()).toEqual(["new", "recent"]);
  });

  it("never throws on a database failure", async () => {
    db.breakConnection();
    await expect(recordHit(HIT)).resolves.toBeUndefined();
  });

  it("deleteHitsForCode removes only that code's hits", async () => {
    await recordHit(HIT);
    await recordHit({ ...HIT, code: "other00001" });
    await deleteHitsForCode(getDb(), HIT.code ?? "");
    const rows = await getDb().select().from(youthProtectionHits);
    expect(rows.map((r) => r.code)).toEqual(["other00001"]);
  });
});
