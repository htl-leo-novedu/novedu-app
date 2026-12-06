import { describe, expect, it } from "vitest";
import { dropBlockedExchanges } from "@/lib/youth-protection/blocked";

type M = { role: string; text: string };
const view = { role: (m: M) => m.role, text: (m: M) => m.text };
const NOTICE = "Blockiert. Blocked.";
const texts = new Set([NOTICE]);

const user = (text: string): M => ({ role: "user", text });
const assistant = (text: string): M => ({ role: "assistant", text });

describe("dropBlockedExchanges", () => {
  it("returns the same array when nothing was blocked", () => {
    const messages = [user("hi"), assistant("hello")];
    expect(dropBlockedExchanges(messages, view, texts)).toBe(messages);
  });

  it("drops each block notice together with the user message right before it", () => {
    const messages = [
      user("hi"),
      assistant("hello"),
      user("bad one"),
      assistant(NOTICE),
      user("bad two"),
      assistant(`  Blockiert.\n Blocked. `),
      user("next"),
    ];
    expect(dropBlockedExchanges(messages, view, texts)).toEqual([
      user("hi"),
      assistant("hello"),
      user("next"),
    ]);
  });

  it("keeps a non-user message before a notice, and ignores a user quoting the notice", () => {
    const tool = { role: "tool", text: "result" };
    expect(dropBlockedExchanges([tool, assistant(NOTICE), user(NOTICE)], view, texts)).toEqual([
      tool,
      user(NOTICE),
    ]);
  });
});
