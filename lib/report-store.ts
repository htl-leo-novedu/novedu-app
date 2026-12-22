import { randomUUID } from "node:crypto";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  ne,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { HOME_TIME_ZONE, type LocalDate } from "@/lib/achievements/time";
import { getDb } from "@/lib/db";
import { authUsers } from "@/lib/db/auth-schema";
import { countRows } from "@/lib/db/count";
import { type PagedResult, type Paging, paginate } from "@/lib/db/paging";
import { codes, reports } from "@/lib/db/schema";
import { type SortColumns, sortOrder } from "@/lib/db/sort-order";
import type { Sort } from "@/lib/db/sorting";
import { containsAny } from "@/lib/db/text-filter";
import type { QuizVerdict } from "@/lib/quiz-types";
import type { ProblemDuration, ReportKind, ReportReaction } from "@/lib/report-types";
import { reportStoreFailure } from "@/lib/store-failure";

// Persistence for student-submitted reports in the `novedu_reports` SQL table
// (GH issue #24) — a student flags exceptional behavior in a chat or a graded
// quiz answer, with a reaction and an optional description, or reports a technical
// problem with its duration (GH issue #297). The submit actions
// (lib/report-actions.ts) write here; the teacher inbox (`/reports`) reads +
// bulk-resolves through here; the code-delete path drops a code's reports inline
// in `deleteCodeRows` (lib/code-stats-store.ts) so the delete stays in the bulk
// transaction.
//
// The reporting student's session user id is ALWAYS stored (even under an anonymous code) —
// one of the four sanctioned user↔activity links besides novedu_user_chats (docs/codes.md).
// This store surfaces ONLY the reporter's own, voluntarily-waived identity: it
// LEFT-JOINs `novedu_user` for the reporter's display name and `novedu_codes`
// for the note/creator, but NEVER joins `novedu_user_chats` or any path that
// would reveal a DIFFERENT student behind a reported thread — the anonymity
// promise for everyone but the reporter stays intact.
//
// SERVER-ONLY: uses node:crypto and the database. Never import from client
// components. Reads never throw — `undefined` signals a database error.

/** How long a technical problem report is kept, resolved or not. The other kinds stay. */
export const PROBLEM_RETENTION_DAYS = 30;

const HOUR_MS = 60 * 60 * 1000;

const problemCutoff = () => new Date(Date.now() - PROBLEM_RETENTION_DAYS * 24 * HOUR_MS);

// Expired problem reports are deleted by the next problem report's insert
// (`insertProblemReport`), so until then every teacher-facing read leaves them out.
const notExpired = () => or(ne(reports.kind, "problem"), gte(reports.createdAt, problemCutoff()));

/** A chat report to persist — proves thread ownership via the HMAC token upstream. */
export interface ChatReportInput {
  code: string;
  /** The reporting student's session user id (`novedu_user.id`). */
  userId: string;
  threadId: string;
  reaction: ReportReaction;
  description: string;
}

/** A quiz-answer report to persist — carries its own snapshot (grading persists nothing). */
export interface QuizReportInput {
  code: string;
  /** The reporting student's session user id (`novedu_user.id`). */
  userId: string;
  questionId: string;
  /** The SERVER's authoritative question text — never a client copy. */
  questionText: string;
  answerText: string;
  feedbackText: string;
  verdict: QuizVerdict;
  hadImages: boolean;
  reaction: ReportReaction;
  description: string;
}

/** A technical problem report to persist. */
export interface ProblemReportInput {
  code: string;
  /** The reporting student's session user id (`novedu_user.id`). */
  userId: string;
  duration: ProblemDuration;
  description: string;
}

/** One report as shown in the teacher inbox — the row plus its resolved joins. */
export interface ReportListRow {
  id: string;
  kind: ReportKind;
  code: string;
  /** The code's teacher note (LEFT JOIN `novedu_codes`), or `null` if the code is gone. */
  codeNote: string | null;
  /** The reporting student's session user id (`novedu_user.id`). */
  userId: string;
  /** The reporter's display name (LEFT JOIN `novedu_user`); the caller falls back to the user id. */
  displayName: string | null;
  /** `null` exactly for a technical problem, which has a `duration` instead. */
  reaction: ReportReaction | null;
  duration: ProblemDuration | null;
  description: string;
  createdAt: Date;
  /** chat only. */
  threadId: string | null;
  /** quiz only (the snapshot the teacher reviews). */
  questionId: string | null;
  questionText: string | null;
  answerText: string | null;
  feedbackText: string | null;
  verdict: QuizVerdict | null;
  hadImages: boolean;
  /** Resolved ⇔ `resolvedAt !== null`; `resolvedBy` is the resolving teacher's session user id. */
  resolvedAt: Date | null;
  resolvedBy: string | null;
}

/** Inbox filter: which resolution states to show. */
export type ReportStatusFilter = "open" | "resolved" | "all";

/**
 * Inserts a chat report. Returns `false` (never throws) on a database error — the
 * submit action then surfaces a generic failure; without a stored row there is
 * nothing to review.
 */
export async function insertChatReport(input: ChatReportInput): Promise<boolean> {
  try {
    await getDb()
      .insert(reports)
      .values({
        id: randomUUID(),
        kind: "chat" satisfies ReportKind,
        code: input.code,
        userId: input.userId,
        reaction: input.reaction,
        description: input.description,
        createdAt: new Date(),
        threadId: input.threadId,
      });
    return true;
  } catch (error) {
    reportStoreFailure("report-store", "inserting a chat report", error);
    return false;
  }
}

/**
 * Inserts a quiz-answer report with its snapshot. Returns `false` (never throws)
 * on a database error. The photos are flagged (`hadImages`) but never stored.
 */
export async function insertQuizReport(input: QuizReportInput): Promise<boolean> {
  try {
    await getDb()
      .insert(reports)
      .values({
        id: randomUUID(),
        kind: "quiz-answer" satisfies ReportKind,
        code: input.code,
        userId: input.userId,
        reaction: input.reaction,
        description: input.description,
        createdAt: new Date(),
        questionId: input.questionId,
        questionText: input.questionText,
        answerText: input.answerText,
        feedbackText: input.feedbackText,
        verdict: input.verdict,
        hadImages: input.hadImages,
      });
    return true;
  } catch (error) {
    reportStoreFailure("report-store", "inserting a quiz report", error);
    return false;
  }
}

/**
 * Inserts a technical problem report, after deleting the expired ones (so the
 * retention needs no job of its own, like the youth protection hits). Returns
 * `false` (never throws) on a database error.
 */
export async function insertProblemReport(input: ProblemReportInput): Promise<boolean> {
  try {
    const db = getDb();
    await db
      .delete(reports)
      .where(and(eq(reports.kind, "problem"), lt(reports.createdAt, problemCutoff())));
    await db.insert(reports).values({
      id: randomUUID(),
      kind: "problem" satisfies ReportKind,
      code: input.code,
      userId: input.userId,
      duration: input.duration,
      description: input.description,
      createdAt: new Date(),
    });
    return true;
  } catch (error) {
    reportStoreFailure("report-store", "inserting a problem report", error);
    return false;
  }
}

/**
 * How many chat reports this student already filed for this thread — the soft-cap
 * check. Returns `undefined` on a database error (the action then declines rather
 * than filing an unbounded row). Never throws.
 */
export async function countChatReports(
  threadId: string,
  userId: string,
): Promise<number | undefined> {
  try {
    const rows = await getDb()
      .select({ n: sql<number>`COUNT(*)`.mapWith(Number) })
      .from(reports)
      .where(
        and(eq(reports.kind, "chat"), eq(reports.threadId, threadId), eq(reports.userId, userId)),
      );
    return rows[0]?.n ?? 0;
  } catch (error) {
    reportStoreFailure("report-store", "counting chat reports", error);
    return undefined;
  }
}

/**
 * How many quiz reports this student already filed for this `(code, question)` —
 * the soft-cap check. Returns `undefined` on a database error. Never throws.
 */
export async function countQuizReports(
  code: string,
  userId: string,
  questionId: string,
): Promise<number | undefined> {
  try {
    const rows = await getDb()
      .select({ n: sql<number>`COUNT(*)`.mapWith(Number) })
      .from(reports)
      .where(
        and(
          eq(reports.kind, "quiz-answer"),
          eq(reports.code, code),
          eq(reports.userId, userId),
          eq(reports.questionId, questionId),
        ),
      );
    return rows[0]?.n ?? 0;
  } catch (error) {
    reportStoreFailure("report-store", "counting quiz reports", error);
    return undefined;
  }
}

/**
 * How many technical problems this student reported for this code in the last 24
 * hours — the soft-cap check. Time-bound, unlike the other two: the code is the only
 * target, and next week's outage is a new problem. Returns `undefined` on a database
 * error. Never throws.
 */
export async function countRecentProblemReports(
  code: string,
  userId: string,
): Promise<number | undefined> {
  try {
    return await getDb().$count(
      reports,
      and(
        eq(reports.kind, "problem"),
        eq(reports.code, code),
        eq(reports.userId, userId),
        gte(reports.createdAt, new Date(Date.now() - 24 * HOUR_MS)),
      ),
    );
  } catch (error) {
    reportStoreFailure("report-store", "counting problem reports", error);
    return undefined;
  }
}

/**
 * Whether this code had a report of the same sort within the last hour, by any student
 * and resolved or not. Technical problems are one sort and reports on AI answers the
 * other, so neither hides the other. Returns `false` on a database error: one mail too
 * many is better than none. Never throws.
 */
export async function hasRecentReport(code: string, kind: ReportKind): Promise<boolean> {
  try {
    const recent = await getDb().$count(
      reports,
      and(
        eq(reports.code, code),
        kind === "problem" ? eq(reports.kind, "problem") : ne(reports.kind, "problem"),
        gte(reports.createdAt, new Date(Date.now() - HOUR_MS)),
      ),
    );
    return recent > 0;
  } catch (error) {
    reportStoreFailure("report-store", "looking for a recent report", error);
    return false;
  }
}

/**
 * Who gets the mail about a code's reports: the teacher who created the code, with what
 * the mail says about the activity. `undefined` when the code or its creator is unknown,
 * and on a database error. Never throws.
 */
export async function getReportRecipient(
  code: string,
): Promise<{ email: string; note: string; module: string } | undefined> {
  try {
    const rows = await getDb()
      .select({ email: authUsers.email, note: codes.note, module: codes.module })
      .from(codes)
      .innerJoin(authUsers, eq(authUsers.id, codes.createdBy))
      .where(eq(codes.code, code));
    return rows[0];
  } catch (error) {
    reportStoreFailure("report-store", "loading a report's recipient", error);
    return undefined;
  }
}

/**
 * The reports for the teacher inbox, filtered IN THE DATABASE (docs/filtered-lists.md)
 * by resolution status, reaction, a free-text search, and — for the "My codes"
 * filter — the code's creating teacher. The reporter's display name comes from a
 * LEFT JOIN on `novedu_user` (BY VALUE, user-id fallback is the caller's) and the code
 * note/creator from a LEFT JOIN on `novedu_codes`; a report whose code was deleted
 * still lists (both joins yield `null`). NEVER joins `novedu_user_chats` — the only
 * identity surfaced is the reporter's own (see the module header). By default ordered
 * so OPEN `holysh` (urgent) reports float to the top, then newest first. Returns
 * `undefined` on a database error. Never throws.
 *
 * `paging` makes the SKIP and the LIMIT part of the SQL too (`LIMIT/OFFSET`,
 * with a COUNT for the total), and `sort` the ORDER BY — an explicit sort REPLACES
 * the urgent-first default, and spans the whole filtered set rather than one page.
 * Omitting both returns every match in the default order, which is what the bearer
 * API route wants.
 */
// The two reads that surface a report row — the list and `getReportById` — share
// their projection, their joins and their row mapper, so the three can never drift
// (and the "NEVER `novedu_user_chats`" invariant is stated in exactly one place).
// Both join keys are primary keys, so a LEFT JOIN can't multiply rows — which is
// also what keeps the list's `COUNT(*)` exact.
const JOIN_REPORTER = eq(authUsers.id, reports.userId);
const JOIN_CODE = eq(codes.code, reports.code);

const REPORT_ROW_SELECTION = {
  id: reports.id,
  kind: reports.kind,
  code: reports.code,
  codeNote: codes.note,
  userId: reports.userId,
  displayName: authUsers.name,
  reaction: reports.reaction,
  duration: reports.duration,
  description: reports.description,
  createdAt: reports.createdAt,
  threadId: reports.threadId,
  questionId: reports.questionId,
  questionText: reports.questionText,
  answerText: reports.answerText,
  feedbackText: reports.feedbackText,
  verdict: reports.verdict,
  hadImages: reports.hadImages,
  resolvedAt: reports.resolvedAt,
  resolvedBy: reports.resolvedBy,
};

// The columns are stored as plain strings; narrow them to the union types the
// callers rely on (an unknown value would already have failed validation on write).
type RawReportRow = Omit<ReportListRow, "kind" | "reaction" | "duration" | "verdict"> & {
  kind: string;
  reaction: string | null;
  duration: string | null;
  verdict: string | null;
};

function toListRow(row: RawReportRow): ReportListRow {
  return {
    ...row,
    kind: row.kind as ReportKind,
    reaction: row.reaction as ReportReaction | null,
    duration: row.duration as ProblemDuration | null,
    verdict: (row.verdict as QuizVerdict | null) ?? null,
  };
}

// The list's WHERE, built once and shared by the COUNT and the row query — they
// must never drift, or a page's total would describe a different set than its rows.
// The search and the "my codes" filter reach into the JOINED tables, which is why
// both queries carry the same two LEFT JOINs.
function listConditions(opts: {
  status: ReportStatusFilter;
  reaction?: ReportReaction;
  search?: string;
  codeCreatedBy?: string;
}): SQL[] {
  const conditions: SQL[] = [];
  const kept = notExpired();
  if (kept) conditions.push(kept);
  if (opts.status === "open") conditions.push(isNull(reports.resolvedAt));
  else if (opts.status === "resolved") conditions.push(isNotNull(reports.resolvedAt));
  if (opts.reaction) conditions.push(eq(reports.reaction, opts.reaction));
  if (opts.codeCreatedBy) conditions.push(eq(codes.createdBy, opts.codeCreatedBy));
  const match = containsAny(opts.search ?? "", [
    reports.description,
    reports.userId,
    authUsers.name,
    reports.code,
    codes.note,
  ]);
  if (match) conditions.push(match);
  return conditions;
}

// The inbox's default lead: open `holysh` reports first — the urgent working set.
// An explicit `?sort=` replaces it (see `sortOrder`); SQL objects are immutable
// descriptors, so reusing this one is safe, like the JOIN constants above.
const URGENT_FIRST = sql`CASE WHEN ${reports.reaction} = 'holysh' AND ${reports.resolvedAt} IS NULL THEN 0 ELSE 1 END`;

// The `Status` column's sort key: what the badge SHOWS (open / resolved), not the
// raw `resolved_at`. Ordering by the timestamp would make "ascending" read
// resolved-first (Postgres sorts the open rows' NULLs last), the inverse of the
// column name — so the key is the two-state expression, ascending = open first.
// Same principle as `ownerLabel()`: a column sorts by exactly what it displays.
const STATUS_RANK = sql`CASE WHEN ${reports.resolvedAt} IS NULL THEN 0 ELSE 1 END`;

/**
 * The `/reports` list's sortable columns (ORDER BY map + `parseSort` allow-list).
 * `code` and `student` order by the JOINED columns the rows lead with; a report
 * whose code row is gone, or whose reporter has no `novedu_user` row, is NULL
 * there and sorts LAST ascending (Postgres puts NULLs last on ASC, first on DESC).
 * `status` orders by `STATUS_RANK` (open = 0, resolved = 1), so ascending reads
 * open-first and `?sort=-status` resolved-first, matching the badge.
 */
export const REPORT_SORT_COLUMNS = {
  reaction: reports.reaction,
  kind: reports.kind,
  code: codes.note,
  student: authUsers.name,
  created: reports.createdAt,
  status: STATUS_RANK,
} satisfies SortColumns;

export async function listReports(opts: {
  status: ReportStatusFilter;
  reaction?: ReportReaction;
  search?: string;
  codeCreatedBy?: string;
  paging?: Paging;
  sort?: Sort;
}): Promise<PagedResult<ReportListRow> | undefined> {
  const conditions = listConditions(opts);
  try {
    return await paginate({
      paging: opts.paging,
      count: () =>
        countRows(reports, conditions, [
          { table: authUsers, on: JOIN_REPORTER },
          { table: codes, on: JOIN_CODE },
        ]),
      // A FRESH builder per call — drizzle builders are stateful and `paginate`
      // may invoke this twice (once more after clamping an over-shot page).
      rows: async (window) => {
        const query = getDb()
          .select(REPORT_ROW_SELECTION)
          .from(reports)
          .leftJoin(authUsers, JOIN_REPORTER)
          .leftJoin(codes, JOIN_CODE)
          .where(and(...conditions))
          .orderBy(
            ...sortOrder(
              opts.sort,
              REPORT_SORT_COLUMNS,
              [URGENT_FIRST, desc(reports.createdAt)],
              asc(reports.id),
            ),
          );
        const rows = await (window ? query.limit(window.limit).offset(window.offset) : query);
        return rows.map(toListRow);
      },
    });
  } catch (error) {
    reportStoreFailure("report-store", "listing reports", error);
    return undefined;
  }
}

/**
 * A single report by id — the single-row twin of `listReports`, with the SAME
 * LEFT JOINs (`novedu_user` for the reporter's display name, `novedu_codes` for
 * the note, both BY VALUE) and, like every read here, NEVER a `novedu_user_chats`
 * join (the only identity surfaced is the reporter's own). Backs the bearer-channel
 * report detail (`GET /api/reports/<id>`, docs/api.md). Returns `null` when no
 * report has that id, `undefined` on a database error. Never throws.
 */
export async function getReportById(id: string): Promise<ReportListRow | null | undefined> {
  try {
    const rows = await getDb()
      .select(REPORT_ROW_SELECTION)
      .from(reports)
      .leftJoin(authUsers, JOIN_REPORTER)
      .leftJoin(codes, JOIN_CODE)
      .where(and(eq(reports.id, id), notExpired()));
    const row = rows[0];
    if (!row) return null;
    return toListRow(row);
  } catch (error) {
    reportStoreFailure("report-store", "loading a report", error);
    return undefined;
  }
}

/**
 * Bulk-sets the resolution state of the given reports. `resolved: true` stamps
 * `resolvedAt = now` + `resolvedBy = teacherId` on the reports that are still
 * OPEN — an already-resolved report keeps its first resolver and time (the
 * resolver's Listener badge, docs/home.md); `resolved: false` (reopen) nulls
 * BOTH columns — `resolvedAt` is the single source of truth for resolution.
 * Returns `false` (never throws) on a database error. A no-op for an empty id list.
 */
export async function setReportsResolved(
  ids: string[],
  resolved: boolean,
  teacherId: string,
): Promise<boolean> {
  if (ids.length === 0) return true;
  try {
    await getDb()
      .update(reports)
      .set(
        resolved
          ? { resolvedAt: new Date(), resolvedBy: teacherId }
          : { resolvedAt: null, resolvedBy: null },
      )
      .where(
        resolved
          ? and(inArray(reports.id, ids), isNull(reports.resolvedAt))
          : inArray(reports.id, ids),
      );
    return true;
  } catch (error) {
    reportStoreFailure("report-store", "updating report resolution", error);
    return false;
  }
}

/**
 * Bulk-deletes the given reports (the inbox's bulk delete, the only way to
 * delete a report). Returns `false` (never throws) on a database error. A no-op
 * for an empty id list.
 */
export async function deleteReports(ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  try {
    await getDb().delete(reports).where(inArray(reports.id, ids));
    return true;
  } catch (error) {
    reportStoreFailure("report-store", "deleting reports", error);
    return false;
  }
}

/** The own-resolved-reports statement: a scan of the partial `user_id` index. */
function ownResolvedDatesStatement(userId: string): SQL {
  return sql`
    SELECT ((r.resolved_at AT TIME ZONE ${HOME_TIME_ZONE})::date)::text AS day
    FROM novedu_reports r
    WHERE r.user_id = ${userId} AND r.resolved_at IS NOT NULL
    ORDER BY r.resolved_at
  `;
}

/**
 * The start page's reports fact group (docs/home.md → Facts): the
 * Vienna-local dates on which the user's OWN reports were resolved, oldest
 * first — one scan of the partial `user_id` index. Only dates leave this
 * function: no code, no report content. Returns `undefined` on a database error
 * (reported with a fixed message, never the raw error — it carries the user
 * id). Never throws.
 */
export async function listOwnResolvedReportDates(userId: string): Promise<LocalDate[] | undefined> {
  try {
    const res = await getDb().execute<{ day: string }>(ownResolvedDatesStatement(userId));
    return res.rows.map((row) => row.day);
  } catch (error) {
    reportStoreFailure("report-store", "list own resolved dates", error);
    return undefined;
  }
}

/** The open-reports statement — open reports per own code, a subselect of the teacher statement. */
function openReportsOfTeacherStatement(teacherId: string): SQL {
  return sql`
    SELECT r.code, count(*) AS open
    FROM novedu_reports r
    JOIN novedu_codes c ON c.code = r.code
    WHERE c.created_by = ${teacherId} AND r.resolved_at IS NULL
      AND (r.kind <> 'problem' OR r.created_at >= ${problemCutoff().toISOString()}::timestamptz)
    GROUP BY r.code
  `;
}

/**
 * The teacher statement. One row of scalar subselects: the open reports per own code (as JSON),
 * how many reports the teacher resolved (`resolved_by`, any code), and the
 * local dates of the first `resolvedCap` of them. The resolved ones are read
 * through the partial `resolved_by` index.
 */
function teacherReportsStatement(teacherId: string, resolvedCap: number): SQL {
  const resolvedByTeacher = sql`r.resolved_by = ${teacherId} AND r.resolved_at IS NOT NULL`;
  return sql`
    SELECT
      (SELECT coalesce(json_agg(json_build_object('code', o.code, 'open', o.open)), '[]'::json)
       FROM (${openReportsOfTeacherStatement(teacherId)}) o) AS open,
      (SELECT count(*) FROM novedu_reports r WHERE ${resolvedByTeacher}) AS resolved,
      (SELECT coalesce(array_agg(f.day ORDER BY f.at), '{}')
       FROM (
         SELECT r.resolved_at AS at,
                ((r.resolved_at AT TIME ZONE ${HOME_TIME_ZONE})::date)::text AS day
         FROM novedu_reports r
         WHERE ${resolvedByTeacher}
         ORDER BY r.resolved_at
         LIMIT ${resolvedCap}
       ) f) AS "resolvedOn"
  `;
}

/**
 * The teacher start page's reports fact group (docs/home.md → Teacher
 * dashboard): the unresolved reports per code for the teacher's OWN codes, and
 * the reports the teacher resolved (a count plus the first `resolvedCap` local
 * dates). Codes, counts and dates leave this function — no reporter, no content.
 * Returns `undefined` on a database error (reported with a fixed message, never
 * the raw error). Never throws.
 */
export async function loadTeacherReports(
  teacherId: string,
  resolvedCap: number,
): Promise<
  { open: { code: string; open: number }[]; resolved: number; resolvedOn: LocalDate[] } | undefined
> {
  try {
    const res = await getDb().execute<{
      open: { code: string; open: number | string }[];
      resolved: number | string;
      resolvedOn: LocalDate[];
    }>(teacherReportsStatement(teacherId, resolvedCap));
    const row = res.rows[0];
    return {
      open: (row?.open ?? []).map((o) => ({ code: o.code, open: Number(o.open) })),
      resolved: Number(row?.resolved ?? 0),
      resolvedOn: row?.resolvedOn ?? [],
    };
  } catch (error) {
    reportStoreFailure("report-store", "load teacher reports", error);
    return undefined;
  }
}
