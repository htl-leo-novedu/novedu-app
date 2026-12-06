import { randomUUID } from "node:crypto";
import { eq, lt } from "drizzle-orm";
import { type DbExecutor, getDb } from "@/lib/db";
import { youthProtectionHits } from "@/lib/db/schema";
import { reportStoreFailure } from "@/lib/store-failure";
import type { Surface } from "@/lib/youth-protection/rules";

// The youth protection check's hits (docs/youth-protection.md, "What is kept"): the
// text of every screened message on which a rule fired, so false positives can be
// judged. No user id, ever. Rows live 30 days: each insert first deletes the expired
// ones, so the table needs no job of its own. A code's rows also go when the code is
// deleted (lib/code-stats-store.ts). Nothing in the app reads the table.
//
// SERVER-ONLY: uses the database.

/** How long a hit is kept. */
export const HIT_RETENTION_DAYS = 30;

export interface YouthProtectionHit {
  code?: string;
  surface: Surface;
  mode: "observe" | "block";
  outcome: "block" | "would_block" | "count";
  category: string | null;
  rules: Record<string, number | "refused">;
  /** Cut exactly as the check judged it. */
  message: string;
  previous?: string;
}

/**
 * Stores one hit and deletes the expired ones. Never throws: a database failure is
 * reported without its parameters (they hold the student's text) and the check goes on.
 */
export async function recordHit(hit: YouthProtectionHit, now: Date = new Date()): Promise<void> {
  try {
    const db = getDb();
    const cutoff = new Date(now.getTime() - HIT_RETENTION_DAYS * 24 * 60 * 60 * 1000);
    await db.delete(youthProtectionHits).where(lt(youthProtectionHits.createdAt, cutoff));
    await db.insert(youthProtectionHits).values({
      id: randomUUID(),
      createdAt: now,
      code: hit.code ?? null,
      surface: hit.surface,
      mode: hit.mode,
      outcome: hit.outcome,
      category: hit.category,
      rules: hit.rules,
      message: hit.message,
      previous: hit.previous ?? null,
    });
  } catch (error) {
    reportStoreFailure("youth-protection-hits", "record", error);
  }
}

/** Deletes one code's hits, inside the code delete's transaction. Throws on a DB error. */
export async function deleteHitsForCode(executor: DbExecutor, code: string): Promise<void> {
  await executor.delete(youthProtectionHits).where(eq(youthProtectionHits.code, code));
}
