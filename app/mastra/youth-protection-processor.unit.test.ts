import type { MastraDBMessage } from "@mastra/core/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { youthProtectionProcessor } from "@/app/mastra/youth-protection-processor";
import { screen } from "@/lib/youth-protection/screen";

const NOTICE = "Blockiert.\n\nBlocked.";

vi.mock("@/lib/youth-protection/screen", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/youth-protection/screen")>()),
  screen: vi.fn(),
  blockTextsOrNone: () => new Set(["Blockiert. Blocked."]),
}));

// The chat hook: which message it screens, with which context, what it drops, and
// that a block aborts with the block text. The screening core is mocked; its own
// behaviour is lib/youth-protection/screen.unit.test.ts.

let seq = 0;
function msg(role: MastraDBMessage["role"], parts: unknown[]): MastraDBMessage {
  seq += 1;
  return {
    id: `m${seq}`,
    role,
    createdAt: new Date(seq),
    content: { format: 2, parts },
  } as MastraDBMessage;
}
const text = (role: MastraDBMessage["role"], t: string) => msg(role, [{ type: "text", text: t }]);

const abort = vi.fn((reason?: string) => {
  throw new Error(`tripwire: ${reason}`);
});

/**
 * One run: `messages` as the processor sees them, the recalled ones first. `fresh` are
 * the client's new messages (Mastra's source tag "input"); the rest came from memory.
 * By default only the newest message is new, as in a normal turn.
 */
async function run(
  messages: MastraDBMessage[],
  fresh: MastraDBMessage[] = messages.slice(-1),
  requestContext?: { get: (key: string) => unknown },
) {
  const processor = youthProtectionProcessor("tutor");
  const messageList = {
    makeMessageSourceChecker: () => ({
      getSource: (m: MastraDBMessage) => (fresh.includes(m) ? "input" : "memory"),
    }),
  };
  // biome-ignore lint/style/noNonNullAssertion: the processor implements processInput
  return processor.processInput!({ messages, messageList, abort, requestContext } as never);
}

const pass = { outcome: "checked", verdict: { blocked: false, message: null } } as const;

beforeEach(() => {
  vi.mocked(screen)
    .mockReset()
    .mockResolvedValue(pass as never);
  abort.mockClear();
});

describe("youthProtectionProcessor", () => {
  it("screens the newest user text with the previous assistant answer and passes it on", async () => {
    const messages = [text("user", "q1"), text("assistant", "a1"), text("user", "q2")];
    expect(await run(messages)).toBe(messages);
    expect(screen).toHaveBeenCalledWith({ text: "q2", previous: "a1", surface: "tutor" });
  });

  it("passes the verified code the route set, for the hits store", async () => {
    const context = { get: (key: string) => (key === "usageCode" ? "c0de" : undefined) };
    const q = text("user", "q");
    await run([q], [q], context);
    expect(screen).toHaveBeenCalledWith({
      text: "q",
      previous: undefined,
      surface: "tutor",
      code: "c0de",
    });
  });

  it("aborts with the block text on a block", async () => {
    vi.mocked(screen).mockResolvedValue({
      outcome: "checked",
      verdict: { blocked: true, message: NOTICE },
    } as never);
    await expect(run([text("user", "bad")])).rejects.toThrow(`tripwire: ${NOTICE}`);
    expect(abort).toHaveBeenCalledWith(NOTICE);
  });

  it("does not screen recalled messages, a tool round trip, or a photo-only message", async () => {
    await run([text("user", "q"), text("assistant", "a")]);
    await run([text("user", "q"), msg("assistant", [{ type: "tool-invocation" }])]);
    await run([msg("user", [{ type: "file", mimeType: "image/png", data: "data:," }])]);
    expect(screen).not.toHaveBeenCalled();
  });

  it("screens a new user message even when a hand-crafted run ends with an assistant message", async () => {
    vi.mocked(screen).mockResolvedValue({
      outcome: "checked",
      verdict: { blocked: true, message: NOTICE },
    } as never);
    const bad = text("user", "bad");
    const filler = text("assistant", "filler");
    await expect(
      run([text("user", "q1"), text("assistant", "a1"), bad, filler], [bad, filler]),
    ).rejects.toThrow(`tripwire: ${NOTICE}`);
    expect(screen).toHaveBeenCalledWith({ text: "bad", previous: "a1", surface: "tutor" });
  });

  it("screens every new user message of a run, and stops at the first block", async () => {
    const first = text("user", "two-a");
    const second = text("user", "two-b");
    await run([first, second], [first, second]);
    expect(screen).toHaveBeenCalledTimes(2);
    expect(screen).toHaveBeenNthCalledWith(1, expect.objectContaining({ text: "two-a" }));
    expect(screen).toHaveBeenNthCalledWith(2, expect.objectContaining({ text: "two-b" }));
  });

  it("reads the legacy flattened content when there are no text parts", async () => {
    const legacy = {
      ...text("user", ""),
      content: { format: 2, parts: [], content: "legacy" },
    } as MastraDBMessage;
    await run([legacy]);
    expect(screen).toHaveBeenCalledWith(expect.objectContaining({ text: "legacy" }));
  });

  it("drops an earlier blocked exchange from the model's input and from what memory stores", async () => {
    const kept = [text("user", "q1"), text("assistant", "a1")];
    const blocked = [text("user", "bad"), text("assistant", NOTICE)];
    const next = text("user", "q2");
    const result = await run([...kept, ...blocked, next]);
    expect(result).toEqual([...kept, next]);
    // The notice is not the previous answer the new message is read against.
    expect(screen).toHaveBeenCalledWith({ text: "q2", previous: "a1", surface: "tutor" });
  });
});
