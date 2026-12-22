"use client";

import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { normalizeTexDelimiters } from "@/lib/tex-delimiters";
import { cn } from "@/lib/utils";
import { CodeBlock } from "./code-block";

// The app's one Markdown renderer: chats, transcripts, quiz questions, texts.
//
// Inline and block math (`$...$`, `$$...$$`, and the `\(...\)` and `\[...\]` models
// write, lib/tex-delimiters.ts) through rehype-katex, fenced code through
// ./code-block. There is no sanitize step, which would strip KaTeX's class names, and
// none is needed: react-markdown does not parse raw HTML and allowlists URL schemes.
// Never add `rehype-raw`: it would make raw HTML live, and this renderer also shows
// untrusted student Markdown.
// The `prose` wrapper (@tailwindcss/typography) owns the markdown text styling:
// Tailwind's preflight strips the UA heading/list/paragraph defaults, so prose
// puts real ones back. Colors are re-mapped to the app foreground in globals.css;
// the `content-none` modifiers drop the plugin's backticks around inline code;
// fenced code opts out entirely via `not-prose` (CodeBlock owns its chrome).
export function MarkdownRenderer({ content, className }: { content: string; className?: string }) {
  return (
    <div
      className={cn(
        "prose prose-code:before:content-none prose-code:after:content-none max-w-none",
        className,
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          code: CodeBlock,
          // CodeBlock renders its own styled container, so drop react-markdown's
          // default <pre> wrapper (`prose` styles a bare <pre> with a dark frame).
          pre: ({ children }) => <>{children}</>,
        }}
      >
        {normalizeTexDelimiters(content)}
      </ReactMarkdown>
    </div>
  );
}
