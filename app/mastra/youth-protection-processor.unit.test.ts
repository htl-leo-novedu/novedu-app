import type { MastraDBMessage } from "@mastra/core/memory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { youthProtectionProcessor } from "@/app/mastra/youth-protection-processor";
import { screen } from "@/lib/youth-protection/screen";

const NOTICE = "Blockiert.\n\nBlocked.";

vi.mock("@/lib/youth-protection/screen", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/youth-protection/screen")>()),
  screen: vi.fn(),
  youthProtection: () => ({ blockTexts: () => new Set(["Blockiert. Blocked."]) }),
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

async function run(messages: MastraDBMessage[]) {
  const processor = youthProtectionProcessor("tutor");
  // biome-ignore lint/style/noNonNullAssertion: the processor implements processInput
  return processor.processInput!({ messages, abort } as never);
}

const pass = { outcome: "checked", verdict: { blocked: false, message: null } } as const;

beforeEach(() => {
  vi.mocked(screen).mockResolvedValue(pass as never);
});

describe("youthProtectionProcessor", () => {
  it("screens the newest user text with the previous assistant answer and passes it on", async () => {
    const messages = [text("user", "q1"), text("assistant", "a1"), text("user", "q2")];
    expect(await run(messages)).toBe(messages);
    expect(screen).toHaveBeenCalledWith({ text: "q2", previous: "a1", surface: "tutor" });
  });

  it("aborts with the block text on a block", async () => {
    vi.mocked(screen).mockResolvedValue({
      outcome: "checked",
      verdict: { blocked: true, message: NOTICE },
    } as never);
    await expect(run([text("user", "bad")])).rejects.toThrow(`tripwire: ${NOTICE}`);
    expect(abort).toHaveBeenCalledWith(NOTICE);
  });

  it("does not screen a run whose newest message is not the student's text", async () => {
    await run([text("user", "q"), text("assistant", "a")]);
    await run([text("user", "q"), msg("assistant", [{ type: "tool-invocation" }])]);
    await run([msg("user", [{ type: "file", mimeType: "image/png", data: "data:," }])]);
    expect(screen).not.toHaveBeenCalled();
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
