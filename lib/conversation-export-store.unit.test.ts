import { describe, expect, it, vi } from "vitest";
import { decodeCursor, MAX_MESSAGES_PER_CONVERSATION } from "@/lib/conversation-export";
import { listConversationPage } from "@/lib/conversation-export-store";
import { seedMessage, seedThread } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

const CODE = "k7f3qz0000";

const text = (t: string) => JSON.stringify({ format: 2, parts: [{ type: "text", text: t }] });

/** A thread under `code` with one user and one assistant message. */
async function seedConversation(id: string, createdAt: string, code = CODE) {
  await seedThread({ id, resourceId: code, createdAt });
  await seedMessage({
    id: `${id}-u`,
    threadId: id,
    role: "user",
    content: text(`q ${id}`),
    createdAt,
  });
  await seedMessage({
    id: `${id}-a`,
    threadId: id,
    role: "assistant",
    content: text(`a ${id}`),
    createdAt: new Date(Date.parse(createdAt) + 2000).toISOString(),
  });
}

describe("listConversationPage", () => {
  it("walks the code's conversations page by page, oldest first", async () => {
    await seedConversation("t1", "2026-10-07T09:00:00Z");
    await seedConversation("t2", "2026-10-07T09:01:00Z");
    await seedConversation("t3", "2026-10-07T09:02:00Z");

    const first = await listConversationPage(CODE, { limit: 2 });
    expect(first?.conversations.map((c) => c.threadId)).toEqual(["t1", "t2"]);
    const after = decodeCursor(first?.nextCursor ?? "");
    expect(after).toEqual({ createdAt: "2026-10-07T09:01:00.000000", id: "t2" });

    const second = await listConversationPage(CODE, { after: after ?? undefined, limit: 2 });
    expect(second?.conversations.map((c) => c.threadId)).toEqual(["t3"]);
    expect(second?.nextCursor).toBeNull();
  });

  it("orders threads with the same start by id, so the cursor never skips one", async () => {
    await seedConversation("t-b", "2026-10-07T09:00:00Z");
    await seedConversation("t-a", "2026-10-07T09:00:00Z");
    const first = await listConversationPage(CODE, { limit: 1 });
    expect(first?.conversations.map((c) => c.threadId)).toEqual(["t-a"]);
    const second = await listConversationPage(CODE, {
      after: decodeCursor(first?.nextCursor ?? "") ?? undefined,
      limit: 1,
    });
    expect(second?.conversations.map((c) => c.threadId)).toEqual(["t-b"]);
  });

  it("exports the messages in order, as plain text with UTC timestamps", async () => {
    await seedConversation("t1", "2026-10-07T09:00:01.5Z");
    const page = await listConversationPage(CODE, { limit: 5 });
    expect(page?.conversations).toEqual([
      {
        threadId: "t1",
        startedAt: "2026-10-07T09:00:01.500Z",
        endedAt: "2026-10-07T09:00:03.500Z",
        truncated: false,
        messages: [
          { role: "user", createdAt: "2026-10-07T09:00:01.500Z", content: "q t1" },
          { role: "assistant", createdAt: "2026-10-07T09:00:03.500Z", content: "a t1" },
        ],
      },
    ]);
  });

  it("leaves out other codes' threads and threads without a user message", async () => {
    await seedConversation("t1", "2026-10-07T09:00:00Z", "other00001");
    await seedThread({ id: "t2", resourceId: CODE });
    await seedMessage({ id: "t2-a", threadId: "t2", role: "assistant" });
    await seedThread({ id: "t3", resourceId: CODE });
    await expect(listConversationPage(CODE, { limit: 5 })).resolves.toEqual({
      conversations: [],
      nextCursor: null,
    });
  });

  it("fails the page (undefined, never a throw) on a message whose content is not JSON", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await seedConversation("t1", "2026-10-07T09:00:00Z");
    await seedMessage({ id: "t1-x", threadId: "t1", role: "assistant", content: "broken" });
    await expect(listConversationPage(CODE, { limit: 5 })).resolves.toBeUndefined();
  });

  it("exports a photo as a placeholder with its type and size, never its bytes", async () => {
    const data = `data:image/png;base64,${Buffer.from("12345678").toString("base64")}`;
    await seedThread({ id: "t1", resourceId: CODE });
    await seedMessage({
      id: "t1-u",
      threadId: "t1",
      role: "user",
      content: JSON.stringify({
        format: 2,
        parts: [
          { type: "text", text: "Look:" },
          { type: "file", data },
        ],
      }),
    });
    const page = await listConversationPage(CODE, { limit: 5 });
    expect(page?.conversations[0]?.messages[0]?.content).toEqual([
      { type: "text", text: "Look:" },
      { type: "image", mimeType: "image/png", bytes: 8 },
    ]);
    expect(JSON.stringify(page)).not.toContain("base64");
  });

  it(`keeps the last ${MAX_MESSAGES_PER_CONVERSATION} messages of a longer thread and marks it truncated`, async () => {
    await seedThread({ id: "t1", resourceId: CODE });
    const total = MAX_MESSAGES_PER_CONVERSATION + 3;
    await db.query(
      `INSERT INTO mastra.mastra_messages (id, thread_id, content, role, type, "createdAt", "createdAtZ")
       SELECT 'm' || i, 't1', json_build_object('parts', json_build_array(json_build_object('type', 'text', 'text', 'm' || i)))::text,
              CASE WHEN i % 2 = 0 THEN 'user' ELSE 'assistant' END, 'v2',
              timestamp '2026-10-07 09:00:00' + i * interval '1 second',
              timestamptz '2026-10-07 09:00:00+00' + i * interval '1 second'
       FROM generate_series(0, $1::int - 1) AS i`,
      [total],
    );
    const [conversation] = (await listConversationPage(CODE, { limit: 5 }))?.conversations ?? [];
    expect(conversation?.truncated).toBe(true);
    expect(conversation?.messages).toHaveLength(MAX_MESSAGES_PER_CONVERSATION);
    expect(conversation?.messages[0]?.content).toBe(`m${total - MAX_MESSAGES_PER_CONVERSATION}`);
    expect(conversation?.messages.at(-1)?.content).toBe(`m${total - 1}`);
  });

  it("returns undefined and never throws on a database error", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.breakConnection();
    await expect(listConversationPage(CODE, { limit: 25 })).resolves.toBeUndefined();
  });
});
