import { and, desc, eq, type SQL, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { authUsers } from "@/lib/db/auth-schema";
import { writingSubmissions } from "@/lib/db/schema";
import { containsAny } from "@/lib/db/text-filter";
import { reportStoreFailure } from "@/lib/store-failure";

// Persistence for writing submissions in the `novedu_writing_submissions` SQL
// table: one saved text per `(code, student)`, upserted on save (single version,
// no history). The access to that table for save, the render component's prefill,
// and the teacher review all go through here. The code-delete paths delete these
// rows inline in `deleteCodeRows` (lib/code-stats-store.ts) so the delete stays in
// the bulk transaction.
//
// SERVER-ONLY: uses the database. Never import from client components.

/** A student's saved writing text, as read back from `novedu_writing_submissions`. */
export interface WritingSubmission {
  code: string;
  /** The student's session user id (`novedu_user.id`). */
  userId: string;
  /** The saved Markdown. */
  text: string;
  /** Last save time, UTC. */
  textUpdatedAt: Date;
}

/**
 * The student's saved text for a code, or `null` if they have not saved one (or
 * on a database error). Used by the render component to prefill the editor.
 */
export async function getSubmission(
  code: string,
  userId: string,
): Promise<WritingSubmission | null> {
  try {
    const rows = await getDb()
      .select()
      .from(writingSubmissions)
      .where(and(eq(writingSubmissions.code, code), eq(writingSubmissions.userId, userId)));
    return rows[0] ?? null;
  } catch (error) {
    reportStoreFailure("writing-store", "reading a submission", error);
    return null;
  }
}

/**
 * Saves a student's text for a code: one INSERT .. ON CONFLICT DO UPDATE,
 * stamping `textUpdatedAt = now`. The PK `(code, userId)` means a student can
 * only ever write their own single row. Throws on a database error — the
 * caller surfaces the failure to the student (an unsaved edit must not look
 * saved).
 */
export async function saveSubmission(input: {
  code: string;
  userId: string;
  text: string;
}): Promise<void> {
  const now = new Date();
  await getDb()
    .insert(writingSubmissions)
    .values({
      code: input.code,
      userId: input.userId,
      text: input.text,
      textUpdatedAt: now,
    })
    .onConflictDoUpdate({
      target: [writingSubmissions.code, writingSubmissions.userId],
      set: { text: input.text, textUpdatedAt: now },
    });
}

/** A student who has saved text for a code — one row of the teacher's savers list. */
export interface Saver {
  /** The student's session user id (`novedu_user.id`). */
  userId: string;
  /**
   * The student's display name (resolved from `novedu_user`), or `null` when no
   * name has been recorded yet — the caller falls back to the `userId` then.
   */
  displayName: string | null;
  /** Last save time, UTC. */
  textUpdatedAt: Date;
  /** Qualifying conversations this student had for this code (≥ 1 user message). */
  conversationCount: number;
}

/**
 * Students who saved text for a code, newest save first, each with a count of
 * their qualifying conversations (threads with ≥ 1 user message). Backs the
 * teacher's savers list; the optional `search` filters by the student's display
 * name OR user id IN THE DATABASE (docs/filtered-lists.md). The display name is resolved
 * by a LEFT JOIN on `novedu_user` (BY VALUE, no FK — the sanctioned cross-table
 * pattern), so a student with no recorded name simply comes back with
 * `displayName: null` and the caller falls back to the `userId`. NO text bodies are read
 * — the list never loads essay content. The conversation count is a correlated
 * subquery joining the Mastra tables BY VALUE in ONE round trip — no N+1. Anonymous
 * codes have no rows, so the list is empty for them. Never throws: an unreachable
 * database reads as an empty list.
 */
export async function listSavers(code: string, opts?: { search?: string }): Promise<Saver[]> {
  try {
    return await getDb()
      .select({
        userId: writingSubmissions.userId,
        displayName: authUsers.name,
        textUpdatedAt: writingSubmissions.textUpdatedAt,
        conversationCount: sql<number>`(
          SELECT COUNT(*) FROM mastra.mastra_threads t
          JOIN novedu_user_chats uc ON uc.thread_id = t.id
          WHERE t."resourceId" = ${writingSubmissions.code}
            AND uc.user_id = ${writingSubmissions.userId}
            AND EXISTS (
              SELECT 1 FROM mastra.mastra_messages m
              WHERE m.thread_id = t.id AND m.role = 'user'
            )
        )`.mapWith(Number),
      })
      .from(writingSubmissions)
      .leftJoin(authUsers, eq(authUsers.id, writingSubmissions.userId))
      .where(
        and(
          eq(writingSubmissions.code, code),
          containsAny(opts?.search ?? "", [writingSubmissions.userId, authUsers.name]),
        ),
      )
      .orderBy(desc(writingSubmissions.textUpdatedAt));
  } catch (error) {
    reportStoreFailure("writing-store", "listing savers", error);
    return [];
  }
}

/**
 * `(user_id, code, at)` for every saved text on one of the teacher's codes whose
 * FROZEN `anonymous` flag is false — a subselect the teacher facts store unions
 * into its identified-students counts (docs/home.md → Teacher dashboard). The
 * row keeps only its LAST save time, so `at` is that (never earlier than the
 * student's first save). The caller only counts and dates them.
 */
export function writersOfTeacherStatement(teacherId: string): SQL {
  return sql`
    SELECT ws.user_id, ws.code, ws.text_updated_at AS at FROM novedu_writing_submissions ws
    JOIN novedu_codes c ON c.code = ws.code
    WHERE c.created_by = ${teacherId} AND NOT c.anonymous
  `;
}
