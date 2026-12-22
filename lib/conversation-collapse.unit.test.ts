import { describe, expect, it } from "vitest";
import { collapseReplayedRuns } from "@/lib/conversation-collapse";

// The pure collapse behind the chat's history load and the conversation export; the
// message shapes and their keys are covered in lib/chat-history.unit.test.ts.

interface Message {
  id: string;
  role: string;
  content: string;
}
const keyOf = (m: Message) => `${m.role}:${m.content}`;

describe("collapseReplayedRuns", () => {
  const u = (text: string): Message => ({ id: crypto.randomUUID(), role: "user", content: text });
  const a = (text: string): Message => ({
    id: crypto.randomUUID(),
    role: "assistant",
    content: text,
  });

  it("returns short conversations untouched", () => {
    expect(collapseReplayedRuns([], keyOf)).toEqual([]);
    const one = [u("hi")];
    expect(collapseReplayedRuns(one, keyOf)).toBe(one);
  });

  it("leaves a clean (non-telescoping) conversation unchanged", () => {
    const messages = [u("hi"), a("hello"), u("more"), a("sure")];
    const result = collapseReplayedRuns(messages, keyOf);
    expect(result.map((m) => m.content)).toEqual(["hi", "hello", "more", "sure"]);
  });

  it("collapses telescoping replays to the final, complete run", () => {
    // Each run re-sends the whole prefix then appends one new turn — the shape
    // Mastra persists.
    const messages = [
      // run 1
      u("hi"),
      a("hello"),
      // run 2 (re-sends hi/hello, adds turn 2)
      u("hi"),
      a("hello"),
      u("q2"),
      a("ans2"),
      // run 3 (re-sends all, adds turn 3)
      u("hi"),
      a("hello"),
      u("q2"),
      a("ans2"),
      u("q3"),
      a("ans3"),
    ];
    const result = collapseReplayedRuns(messages, keyOf);
    expect(result.map(keyOf)).toEqual([
      "user:hi",
      "assistant:hello",
      "user:q2",
      "assistant:ans2",
      "user:q3",
      "assistant:ans3",
    ]);
  });

  it("preserves a genuinely retyped opening line (not a prefix of the next run)", () => {
    // The student literally retypes the first message mid-conversation. Because
    // the second 'run' is NOT a prefix of anything after it, no content is lost.
    const messages = [u("start"), a("ok"), u("start"), a("again")];
    const result = collapseReplayedRuns(messages, keyOf);
    expect(result.map(keyOf)).toEqual([
      "user:start",
      "assistant:ok",
      "user:start",
      "assistant:again",
    ]);
  });

  it("collapses replays even when the final run is missing its last reply", () => {
    const messages = [
      u("hi"),
      a("hello"),
      // final run re-sends the prefix and ends on an unanswered user turn
      u("hi"),
      a("hello"),
      u("pending"),
    ];
    const result = collapseReplayedRuns(messages, keyOf);
    expect(result.map(keyOf)).toEqual(["user:hi", "assistant:hello", "user:pending"]);
  });

  it("dedupes on rendered content, ignoring differing ids", () => {
    const messages: Message[] = [
      { id: "x1", role: "user", content: "hi" },
      { id: "x2", role: "assistant", content: "hello" },
      { id: "y1", role: "user", content: "hi" },
      { id: "y2", role: "assistant", content: "hello" },
      { id: "y3", role: "user", content: "next" },
    ];
    const result = collapseReplayedRuns(messages, keyOf);
    expect(result.map((m) => m.content)).toEqual(["hi", "hello", "next"]);
  });
});
