"use client";

import { createContext, type HTMLAttributes, type ReactNode, useContext, useMemo } from "react";
import { ShieldIcon } from "@/components/icons";
import { cn } from "@/lib/utils";
import { normalizeBlockText } from "@/lib/youth-protection/rules";

// What a student sees when the youth protection check holds a message back
// (docs/youth-protection.md): one quiet notice on every surface, the chat (tutor,
// writing, quiz discussion) and the quiz answer. It is not an error and not the AI
// speaking: a quiet ink-wash well (the centered notices' tint, so it sits inside a
// card or a chat without becoming a nested card) led by a shield, never the
// destructive colour and never a plain assistant bubble with a copy toolbar.
//
// A block text is "German\n\nEnglish" (formatMessage in lib/youth-protection/rules.ts);
// the two languages render as two paragraphs, each with its `lang`.

const BlockTextsContext = createContext<ReadonlySet<string>>(new Set());

/**
 * Hands the code page's chats the block texts, so an assistant message carrying one
 * renders as the notice. The texts come from the server's rules (they are public in
 * `youth-protection/rules.yaml`); no texts means no notice is recognised.
 */
export function BlockTextsProvider({ texts, children }: { texts: string[]; children: ReactNode }) {
  const value = useMemo(() => new Set(texts), [texts]);
  return <BlockTextsContext.Provider value={value}>{children}</BlockTextsContext.Provider>;
}

/** True when `content` is one of the block texts, whitespace-insensitive. */
export function useIsBlockText(content: string | undefined): boolean {
  const texts = useContext(BlockTextsContext);
  return content !== undefined && texts.has(normalizeBlockText(content));
}

export function BlockNotice({
  text,
  className,
  ...props
}: { text: string } & HTMLAttributes<HTMLDivElement>) {
  const [de, ...rest] = text.trim().split(/\n\s*\n/);
  const en = rest.join("\n\n");
  return (
    <div
      data-testid="block-notice"
      className={cn(
        "flex max-w-prose gap-3 rounded-lg border border-foreground/10 bg-foreground/5 px-4 py-3 text-sm",
        className,
      )}
      {...props}
    >
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-background ring-1 ring-foreground/10">
        <ShieldIcon className="size-3.5 text-foreground/70" />
      </span>
      <div className="flex min-w-0 flex-col gap-1.5 pt-1 leading-relaxed">
        <p lang="de">{de}</p>
        {en ? (
          <p lang="en" className="text-foreground/65">
            {en}
          </p>
        ) : null}
      </div>
    </div>
  );
}
