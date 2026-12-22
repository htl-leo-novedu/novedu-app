// Models often write formulas as `\(…\)` and `\[…\]`, whatever the prompt says.
// Markdown reads those backslashes as escapes, so the student would see raw LaTeX.
// This turns them into the `$…$` and `$$` fences remark-math knows.
//
// - Code (fenced or inline) and existing `$$…$$` math stay as they are.
// - `\[…\]` counts as a formula only when it stands on lines of its own: within a
//   sentence, `a\[0\]` is ordinary Markdown for a literal bracket.
// - An unfinished formula of a streaming reply stays raw until its end arrives.

const PATTERN = new RegExp(
  [
    // Fenced code (group 1 is the fence), to its end or the end of the text.
    String.raw`^[ \t>]*(\x60{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^[ \t>]*\1[\x60~]*[ \t]*$|(?![\s\S]))`,
    // Inline code (group 2 is the run of backticks).
    String.raw`(?<!\x60)(\x60+)(?!\x60)[\s\S]*?[^\x60]\2(?!\x60)`,
    // Existing block math.
    String.raw`\$\$[\s\S]*?\$\$`,
    // `\[…\]` on lines of its own: indent (3) and formula (4).
    String.raw`^([ \t>]*)\\\[([\s\S]+?)\\\][ \t]*$`,
    // `\(…\)`: formula (5).
    String.raw`(?<!\\)\\\(([^$]+?)\\\)`,
  ].join("|"),
  "gm",
);

export function normalizeTexDelimiters(markdown: string): string {
  if (!markdown.includes("\\(") && !markdown.includes("\\[")) return markdown;
  return markdown.replace(
    PATTERN,
    (match, _fence, _ticks, indent?: string, block?: string, inline?: string) => {
      if (block?.trim()) return `${indent}$$\n${indent}${block.trim()}\n${indent}$$`;
      if (inline?.trim()) return `$${inline.trim()}$`;
      return match;
    },
  );
}
