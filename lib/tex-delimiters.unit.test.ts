import { describe, expect, it } from "vitest";
import { normalizeTexDelimiters } from "./tex-delimiters";

describe("normalizeTexDelimiters", () => {
  it.each([
    ["inline", "Time \\(O(n \\log n)\\) and \\( n^2 \\).", "Time $O(n \\log n)$ and $n^2$."],
    ["in a table", "| a | \\(n\\) |", "| a | $n$ |"],
    ["block", "So:\n\n\\[\nx = 1\n\\]\n\nDone", "So:\n\n$$\nx = 1\n$$\n\nDone"],
    ["block on one line", "\\[ x = 1 \\]", "$$\nx = 1\n$$"],
    ["block in a list item", "1. So\n   \\[ x \\]", "1. So\n   $$\n   x\n   $$"],
    ["block with line spacing", "\\[\na \\\\[4pt] b\n\\]", "$$\na \\\\[4pt] b\n$$"],
  ])("converts %s", (_name, input, expected) => {
    expect(normalizeTexDelimiters(input)).toBe(expected);
  });

  it.each([
    ["inline code", "Write `\\(x\\)` or ``a ` \\(x\\)``."],
    ["fenced code", "```tex\n\\[ x \\]\n\\(y\\)\n```"],
    ["an unfinished fence", "```tex\n\\[\nx\n\\]\n"],
    ["existing block math", "$$\na \\\\[4pt] \\text{\\(b\\)}\n$$"],
    ["escaped brackets in a sentence", "The first item is a\\[0\\]."],
    ["an unfinished formula", "So \\(x + "],
    ["an escaped backslash", "C:\\\\(x\\)"],
    ["an empty pair", "\\[ \\]"],
  ])("leaves %s alone", (_name, input) => {
    expect(normalizeTexDelimiters(input)).toBe(input);
  });

  it("converts after code", () => {
    expect(normalizeTexDelimiters("```\n\\(a\\)\n```\n\\(b\\)")).toBe("```\n\\(a\\)\n```\n$b$");
  });
});
