import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { authUsers } from "@/lib/db/auth-schema";
import { codes } from "@/lib/db/schema";

// Seed rows for the store tests on the in-memory database (tests/test-db.ts).
// Each helper fills the NOT NULL columns with neutral values; a test overrides
// what it is about.

type CodeRow = typeof codes.$inferInsert;

/** One `novedu_codes` row: a tutor code by `teacher-1`, open, attributed chats off. */
export async function seedCode(overrides: Partial<CodeRow> & { code: string }): Promise<CodeRow> {
  const row: CodeRow = {
    module: "tutor",
    createdBy: "teacher-1",
    fileUrl: "https://fixtures.test/tutor.yaml",
    createdAt: new Date("2026-09-01T08:00:00Z"),
    ...overrides,
  };
  await getDb().insert(codes).values(row);
  return row;
}

/** One `novedu_user` row; the e-mail is derived from the id. */
export async function seedUser(
  id: string,
  overrides: Partial<typeof authUsers.$inferInsert> = {},
): Promise<void> {
  await getDb()
    .insert(authUsers)
    .values({ id, name: id, email: `${id}@example.test`, ...overrides });
}

/**
 * One Mastra thread, as Mastra Memory writes it: `resourceId` is the code the
 * chat ran under (docs/codes.md, the join model).
 */
export async function seedThread(t: {
  id: string;
  resourceId: string;
  createdAt?: string;
  title?: string;
}): Promise<void> {
  const at = t.createdAt ?? "2026-09-02T10:00:00Z";
  await getDb().execute(sql`
    INSERT INTO mastra.mastra_threads (id, "resourceId", title, "createdAt", "updatedAt", "createdAtZ", "updatedAtZ")
    VALUES (${t.id}, ${t.resourceId}, ${t.title ?? ""}, ${at}::timestamptz AT TIME ZONE 'UTC',
            ${at}::timestamptz AT TIME ZONE 'UTC', ${at}::timestamptz, ${at}::timestamptz)`);
}

/** One Mastra message in a thread; `content` is Mastra's JSON-encoded body. */
export async function seedMessage(m: {
  id: string;
  threadId: string;
  role: "user" | "assistant" | "system" | "tool";
  content?: string;
  createdAt?: string;
  resourceId?: string;
}): Promise<void> {
  const at = m.createdAt ?? "2026-09-02T10:00:00Z";
  await getDb().execute(sql`
    INSERT INTO mastra.mastra_messages (id, thread_id, content, role, type, "createdAt", "createdAtZ", "resourceId")
    VALUES (${m.id}, ${m.threadId}, ${m.content ?? '{"format":2,"parts":[{"type":"text","text":"hi"}]}'},
            ${m.role}, 'v2', ${at}::timestamptz AT TIME ZONE 'UTC', ${at}::timestamptz, ${m.resourceId ?? null})`);
}
