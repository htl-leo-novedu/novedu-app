import { describe, expect, it } from "vitest";
import { loadThreadBoardCalls } from "@/lib/tutor-board-store";
import { seedMessage, seedThread } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

const db = setupTestDb();

const CODE = "c0de000000";
const THREAD = "0b6f0c1e-1111-4222-8333-444455556666";

/** An assistant message as Mastra stores it: JSON.stringify of the v2 envelope. */
const board = (toolCallId: string, args: unknown, result: unknown = { ok: true }) =>
  JSON.stringify({
    format: 2,
    parts: [
      {
        type: "tool-invocation",
        toolInvocation: { state: "result", toolCallId, toolName: "board", args, result },
      },
      { type: "text", text: "Look at the board." },
    ],
  });

describe("loadThreadBoardCalls", () => {
  it("returns the thread's applied board calls oldest first, once each", async () => {
    await seedThread({ id: THREAD, resourceId: CODE });
    const messages: [string, "user" | "assistant", string, string][] = [
      ["m3", "assistant", board("call-2", { add: "b" }), "2026-10-09T11:00:03Z"],
      ["m1", "assistant", board("call-1", { add: "a" }), "2026-10-09T11:00:01Z"],
      // Mastra stores a replayed run again: the same call id counts once.
      ["m4", "assistant", board("call-1", { add: "a" }), "2026-10-09T11:00:04Z"],
      ["m5", "assistant", board("call-3", { add: "c" }, { ok: false }), "2026-10-09T11:00:05Z"],
      // A student's message is never read, even one that names the tool.
      ["m2", "user", board("call-x", { add: "x" }), "2026-10-09T11:00:02Z"],
    ];
    for (const [id, role, content, createdAt] of messages)
      await seedMessage({ id, threadId: THREAD, role, content, createdAt });

    await expect(loadThreadBoardCalls(CODE, THREAD)).resolves.toEqual([
      { id: "call-1", input: { add: "a" } },
      { id: "call-2", input: { add: "b" } },
    ]);
  });

  it("reads nothing of another code's thread", async () => {
    await seedThread({ id: THREAD, resourceId: "other00001" });
    await seedMessage({ id: "m1", threadId: THREAD, role: "assistant", content: board("c", {}) });
    await expect(loadThreadBoardCalls(CODE, THREAD)).resolves.toEqual([]);
  });

  it("answers a malformed thread id with [] and throws on a database error", async () => {
    db.breakConnection();
    await expect(loadThreadBoardCalls(CODE, "not a thread")).resolves.toEqual([]);
    await expect(loadThreadBoardCalls(CODE, THREAD)).rejects.toThrow();
  });
});
