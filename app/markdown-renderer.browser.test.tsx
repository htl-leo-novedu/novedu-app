import { expect, test } from "vitest";
import { render } from "vitest-browser-react";
// The stylesheets in the root layout's order.
import "katex/dist/katex.min.css";
import "@/app/globals.css";
import { MarkdownRenderer } from "@/app/markdown-renderer";

// A chat reply as the student sees it. The typography plugin puts backticks around
// inline code: pins that they stay away, and that math and fenced code render as KaTeX
// and as the code block.

const REPLY = [
  "Schauen wir auf `[5, 2, 4, 1]`.",
  "",
  "Inline $a^2 + b^2 = c^2$ und als Block:",
  "",
  "$$",
  "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}",
  "$$",
  "",
  "```ts",
  "const a = [5, 2];",
  "```",
].join("\n");

test("a chat reply shows inline code without backticks, math and a code block", async () => {
  const screen = await render(<MarkdownRenderer content={REPLY} />);

  const inline = screen.container.querySelector("p code");
  if (!inline) throw new Error("no inline code rendered");
  expect(getComputedStyle(inline, "::before").content).toBe("none");
  expect(getComputedStyle(inline, "::after").content).toBe("none");

  // Inline math in the text, block math in display mode.
  expect(screen.container.querySelector("p .katex")).not.toBeNull();
  expect(screen.container.querySelector(".katex-display")).not.toBeNull();

  // The fenced block goes through CodeBlock: language header + copy button.
  await expect.element(screen.getByText("ts", { exact: true })).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /copy/i })).toBeVisible();
});
