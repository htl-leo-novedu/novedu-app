import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, gte, inArray, lt, lte, ne, not, sql, sum } from "drizzle-orm";
import { localDateOf, startOfLocalDay } from "@/lib/achievements/time";
import { getDb } from "@/lib/db";
import { countRows } from "@/lib/db/count";
import { type Paging, paginate } from "@/lib/db/paging";
import { studentMedia as media, usageByCode, usageByUser } from "@/lib/db/schema";
import { sortOrder } from "@/lib/db/sort-order";
import type { Sort } from "@/lib/db/sorting";
import { containsAny } from "@/lib/db/text-filter";
import { createHomeCache } from "@/lib/home-cache";
import { readMediaFile, removeMediaFile } from "@/lib/media-files";
import type { SpeechInput } from "@/lib/speech/input";
import { reportStoreFailure } from "@/lib/store-failure";
import { hourBucket, MEDIA_USAGE_CODE } from "@/lib/usage-store";

export type Attempt = typeof media.$inferSelect;
export const MAX_RETRIES = 3;
export const MEDIA_SORT = { title: media.title, date: media.startedAt };
const owned = (owner: string, id: string) => and(eq(media.ownerId, owner), eq(media.id, id));
const generating = (now: Date) =>
  sql<boolean>`(${media.state} = 'generating' and ${gt(media.startedAt, new Date(now.getTime() - 600_000))})`;
const failed = (now: Date) => and(ne(media.state, "ready"), not(generating(now)));
const current = (job: Attempt) =>
  and(owned(job.ownerId, job.id), eq(media.startedAt, job.startedAt), generating(new Date()));

// Shared between the home page and the bundles that publish or delete media.
type Latest = Awaited<ReturnType<typeof readLatest>>;
const shared = globalThis as typeof globalThis & {
  mediaHomeCache?: ReturnType<typeof createHomeCache<Latest>>;
};
shared.mediaHomeCache ??= createHomeCache<Latest>({
  cacheable: (rows) => rows !== undefined,
});
const homeCache = shared.mediaHomeCache;

export function latestMedia(owner: string) {
  return homeCache.get(owner, () => readLatest(owner));
}

async function readLatest(owner: string) {
  try {
    return await getDb()
      .select({ id: media.id, title: media.title, readyAt: media.readyAt })
      .from(media)
      .where(and(eq(media.ownerId, owner), eq(media.state, "ready")))
      .orderBy(desc(media.readyAt), desc(media.id))
      .limit(5);
  } catch (error) {
    reportStoreFailure("media", "latest", error);
  }
}

export async function listMedia(owner: string, q: string, paging: Paging, sort?: Sort) {
  const search = containsAny(q, [media.title]);
  const conditions = [eq(media.ownerId, owner), ...(search ? [search] : [])];
  const active = generating(new Date());
  try {
    return await paginate({
      paging,
      count: () => countRows(media, conditions),
      rows: async (window) =>
        getDb()
          .select({
            id: media.id,
            title: media.title,
            script: media.script,
            startedAt: media.startedAt,
            retries: media.retries,
            failure: media.failure,
            state: sql<
              Attempt["state"]
            >`case when ${active} then 'generating' when ${media.state} = 'ready' then 'ready' else 'failed' end`,
            interrupted: sql<boolean>`${media.state} = 'generating' and not ${active}`,
          })
          .from(media)
          .where(and(...conditions))
          .orderBy(...sortOrder(sort, MEDIA_SORT, [desc(media.startedAt)], desc(media.id)))
          .limit(window?.limit ?? paging.pageSize)
          .offset(window?.offset ?? 0),
    });
  } catch (error) {
    reportStoreFailure("media", "list", error);
  }
}

export async function loadMedia(owner: string, id: string) {
  try {
    const [row] = await getDb()
      .select({ id: media.id })
      .from(media)
      .where(and(owned(owner, id), eq(media.state, "ready")));
    if (row) return await readMediaFile(owner, row.id);
  } catch (error) {
    reportStoreFailure("media", "audio", error);
  }
  return null;
}

export async function deleteMedia(owner: string, ids: string[]) {
  try {
    const removed = await getDb()
      .delete(media)
      .where(and(eq(media.ownerId, owner), inArray(media.id, ids), not(generating(new Date()))))
      .returning({ id: media.id });
    homeCache.invalidate(owner);
    await Promise.all(
      removed.map(({ id }) =>
        removeMediaFile(owner, id).catch((error) => reportStoreFailure("media", "unlink", error)),
      ),
    );
    return removed.length;
  } catch (error) {
    reportStoreFailure("media", "delete", error);
  }
}

type Recording = { title: string; script: SpeechInput; characters: number };

// Approximate admission. In-flight work includes jobs still waiting for a slot.
async function refusal(owner: string, characters: number, stageLimit: number, now: Date) {
  const db = getDb();
  const hour = hourBucket(now);
  const week = new Date(hour.getTime() - 167 * 3_600_000);
  const month = startOfLocalDay(`${localDateOf(now).slice(0, 8)}01`);
  const [[pending], [user], [stage]] = await Promise.all([
    db
      .select({
        total: sum(media.characters),
        mine: sql<number>`coalesce(sum(${media.characters}) filter (where ${media.ownerId} = ${owner}), 0)`.mapWith(
          Number,
        ),
        count: sql<number>`count(*) filter (where ${media.ownerId} = ${owner})`.mapWith(Number),
      })
      .from(media)
      .where(generating(now)),
    db
      .select({ total: sum(usageByUser.ttsCharacters) })
      .from(usageByUser)
      .where(
        and(
          eq(usageByUser.userId, owner),
          gte(usageByUser.hour, week),
          lte(usageByUser.hour, hour),
        ),
      ),
    db
      .select({ total: sum(usageByCode.ttsCharacters) })
      .from(usageByCode)
      .where(
        and(
          eq(usageByCode.code, MEDIA_USAGE_CODE),
          gte(usageByCode.hour, month),
          lte(usageByCode.hour, hour),
        ),
      ),
  ]);
  if (!pending || !user || !stage) throw new Error("Missing usage totals");
  if (pending.count >= 2) return "Two podcasts are already generating. Check My Media.";
  if (Number(user.total) + pending.mine + characters > 10_000)
    return "Your weekly podcast allowance is too low. Try again in a few days.";
  if (Number(stage.total) + Number(pending.total) + characters > stageLimit)
    return "The school's monthly podcast allowance is too low.";
}

export async function startAttempt(
  owner: string,
  request: Recording | string,
  stageLimit: number,
): Promise<Attempt | string> {
  const db = getDb();
  const now = new Date();
  const unavailable = "This recording cannot be retried.";
  if (typeof request !== "string") {
    const reason = await refusal(owner, request.characters, stageLimit, now);
    if (reason) return reason;
    const [row] = await db
      .insert(media)
      .values({ ...request, id: randomUUID(), ownerId: owner, startedAt: now })
      .returning();
    if (!row) throw new Error("Missing recording");
    return row;
  }
  const eligible = and(owned(owner, request), failed(now), lt(media.retries, MAX_RETRIES));
  const [previous] = await db
    .select({ characters: media.characters, retries: media.retries })
    .from(media)
    .where(eligible);
  if (!previous) return unavailable;
  const reason = await refusal(owner, previous.characters, stageLimit, now);
  if (reason) return reason;
  const [row] = await db
    .update(media)
    .set({ state: "generating", failure: null, startedAt: now, retries: previous.retries + 1 })
    .where(and(eligible, eq(media.retries, previous.retries)))
    .returning();
  return row ?? unavailable;
}

export async function isCurrent(job: Attempt) {
  const [row] = await getDb().select({ id: media.id }).from(media).where(current(job));
  return !!row;
}

export async function markFailed(job: Attempt, failure: NonNullable<Attempt["failure"]>) {
  await getDb().update(media).set({ state: "failed", failure }).where(current(job));
}

export async function finishAttempt(job: Attempt, publish: () => Promise<void>) {
  // The guarded update locks this row. Ready becomes visible only after
  // rename succeeds. A stale completion cannot replace a retry's MP3.
  await getDb().transaction(async (tx) => {
    const [row] = await tx
      .update(media)
      .set({ state: "ready", readyAt: new Date() })
      .where(current(job))
      .returning({ id: media.id });
    if (row) await publish();
  });
  homeCache.invalidate(job.ownerId);
}
