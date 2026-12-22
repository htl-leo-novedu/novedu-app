import type { UIMessage } from "ai";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The chat's load path: stored Mastra rows through the REAL `toAISdkMessages`
// and the allowlist, so a test sees exactly what reaches the browser. Only the
// agent's memory is faked.

const getThreadById = vi.hoisted(() => vi.fn());
const recall = vi.hoisted(() => vi.fn());
const getMemory = vi.hoisted(() => vi.fn());
const reportStoreFailure = vi.hoisted(() => vi.fn());

vi.mock("@/app/mastra", () => ({
  mastra: { getAgentById: () => ({ getMemory }) },
}));
vi.mock("@/lib/store-failure", () => ({ reportStoreFailure }));

import { allowlistChatMessages, loadChatHistory, storedRowsToMessages } from "@/lib/chat-history";

const CODE = "a1b2c3d4e5";
const THREAD = "11111111-2222-3333-4444-555555555555";
const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** A stored Mastra row (format 2), as `memory.recall()` returns it. */
function row(id: string, role: "user" | "assistant", parts: unknown[], metadata = {}) {
  return {
    id,
    role,
    createdAt: new Date("2026-12-10T10:00:00Z"),
    threadId: THREAD,
    resourceId: CODE,
    content: { format: 2, parts, metadata },
  };
}

const boardInvocation = (id: string, result: unknown) => ({
  type: "tool-invocation",
  toolInvocation: { state: "result", toolCallId: id, toolName: "board", args: { n: 1 }, result },
});

beforeEach(() => {
  vi.clearAllMocks();
  getMemory.mockResolvedValue({ getThreadById, recall });
  getThreadById.mockResolvedValue({ id: THREAD, resourceId: CODE });
  recall.mockResolvedValue({ messages: [] });
});

describe("loadChatHistory", () => {
  it("restores text, photos and applied board calls, and nothing else", async () => {
    recall.mockResolvedValue({
      messages: [
        row(
          "u1",
          "user",
          [
            { type: "text", text: "Look" },
            { type: "file", data: PNG, mimeType: "image/png" },
          ],
          { threadId: THREAD, resourceId: CODE },
        ),
        row(
          "a1",
          "assistant",
          [
            { type: "step-start" },
            boardInvocation("c1", { ok: true, board: "…" }),
            boardInvocation("c2", { ok: false, errors: ["x"] }),
            {
              type: "tool-invocation",
              toolInvocation: {
                state: "result",
                toolCallId: "c3",
                toolName: "random_number",
                args: {},
                result: 4,
              },
            },
            { type: "reasoning", reasoning: "hmm", details: [] },
            { type: "text", text: "Done" },
          ],
          { provider: "scch", modelId: "secret-model" },
        ),
      ],
    });

    const messages = await loadChatHistory({ agentId: "tutor", code: CODE, threadId: THREAD });

    expect(messages).toEqual([
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Look" },
          { type: "file", mediaType: "image/png", url: PNG },
        ],
      },
      {
        id: "a1",
        role: "assistant",
        parts: [
          { type: "step-start" },
          {
            type: "tool-board",
            toolCallId: "c1",
            state: "output-available",
            input: { n: 1 },
            output: { ok: true, board: "…" },
          },
          { type: "text", text: "Done" },
        ],
      },
    ]);
    expect(recall).toHaveBeenCalledWith(
      expect.objectContaining({ threadId: THREAD, perPage: false }),
    );
  });

  it("returns [] for a thread nothing was sent to yet", async () => {
    getThreadById.mockResolvedValue(null);
    expect(await loadChatHistory({ agentId: "tutor", code: CODE, threadId: THREAD })).toEqual([]);
    expect(recall).not.toHaveBeenCalled();
  });

  it("refuses a thread of another code", async () => {
    getThreadById.mockResolvedValue({ id: THREAD, resourceId: "zzzzzzzzzz" });
    expect(
      await loadChatHistory({ agentId: "tutor", code: CODE, threadId: THREAD }),
    ).toBeUndefined();
    expect(recall).not.toHaveBeenCalled();
  });

  it("refuses a malformed thread id without reading", async () => {
    expect(
      await loadChatHistory({ agentId: "tutor", code: CODE, threadId: "../x" }),
    ).toBeUndefined();
    expect(getMemory).not.toHaveBeenCalled();
  });

  it("reports a read failure and returns undefined", async () => {
    recall.mockRejectedValue(new Error("db down"));
    expect(
      await loadChatHistory({ agentId: "tutor", code: CODE, threadId: THREAD }),
    ).toBeUndefined();
    expect(reportStoreFailure).toHaveBeenCalledOnce();
  });
});

describe("storedRowsToMessages (the teacher's transcript)", () => {
  const stored = (id: string, role: string, content: unknown) => ({
    id,
    role,
    content: typeof content === "string" ? content : JSON.stringify(content),
    createdAt: "2026-12-10T10:00:00Z",
  });

  it("converts raw rows and skips non-chat roles and unreadable rows", () => {
    expect(
      storedRowsToMessages([
        stored("s", "system", { format: 2, parts: [{ type: "text", text: "prompt" }] }),
        stored("bad", "user", "not json{"),
        stored("empty", "user", {}),
        stored("u1", "user", {
          format: 2,
          parts: [
            { type: "text", text: "Look" },
            { type: "file", data: PNG, mimeType: "image/png" },
          ],
        }),
        stored("a1", "assistant", { format: 2, parts: [{ type: "text", text: "Nice" }] }),
      ]),
    ).toEqual([
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Look" },
          { type: "file", mediaType: "image/png", url: PNG },
        ],
      },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Nice" }] },
    ]);
  });
});

describe("allowlistChatMessages", () => {
  it("drops an error part, metadata and a message left empty", () => {
    const messages = allowlistChatMessages([
      {
        id: "u1",
        role: "user",
        metadata: { threadId: THREAD },
        parts: [{ type: "text", text: "Hi" }],
      },
      {
        id: "a1",
        role: "assistant",
        metadata: { provider: "x" },
        parts: [{ type: "step-start" }, { type: "error", errorText: "upstream said: …" }],
      },
    ]);
    expect(messages).toEqual([{ id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] }]);
  });

  it("drops system rows, non-image files and http photo URLs", () => {
    const messages = allowlistChatMessages([
      { id: "s", role: "system", parts: [{ type: "text", text: "prompt" }] },
      {
        id: "u1",
        role: "user",
        parts: [
          { type: "text", text: "Hi" },
          { type: "file", mediaType: "application/pdf", url: "data:application/pdf;base64,AA==" },
          { type: "file", mediaType: "image/png", url: "https://example.com/a.png" },
          { type: "text", text: "" },
        ],
      },
    ]);
    expect(messages).toEqual([{ id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] }]);
  });

  it("keeps only known fields of a board part", () => {
    const [message] = allowlistChatMessages([
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "dynamic-tool",
            toolName: "board",
            toolCallId: "c1",
            state: "output-available",
            input: {},
            output: { ok: true },
            callProviderMetadata: { secret: 1 },
          },
        ],
      },
    ]);
    expect(message?.parts).toEqual([
      {
        type: "tool-board",
        toolCallId: "c1",
        state: "output-available",
        input: {},
        output: { ok: true },
      },
    ]);
  });

  it("collapses a telescoped replay from an old conversation", () => {
    const user = (id: string, text: string): UIMessage => ({
      id,
      role: "user",
      parts: [{ type: "text", text }],
    });
    const reply = (id: string, text: string): UIMessage => ({
      id,
      role: "assistant",
      parts: [{ type: "text", text }],
    });
    const messages = allowlistChatMessages([
      user("u1", "one"),
      reply("a1", "first"),
      user("u1b", "one"),
      reply("a1b", "first"),
      user("u2", "two"),
      reply("a2", "second"),
    ]);
    // The last run is the full conversation; the replayed prefix before it goes.
    expect(messages.map((m) => m.id)).toEqual(["u1b", "a1b", "u2", "a2"]);
  });
});
