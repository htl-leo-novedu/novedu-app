"use client";

import { useEffect, useRef } from "react";
import { MarkdownRenderer } from "@/app/markdown-renderer";
import { ContentImage } from "@/components/content-image";
import { Button } from "@/components/ui/button";
import { cardVariants } from "@/components/ui/card";
import type { ResolvedQuizQuestion } from "@/lib/quiz-types";
import type { LoadAudioResult } from "@/lib/speech/quiz-audio";
import { cn } from "@/lib/utils";
import { ComprehensionMaterial } from "./comprehension-material";

// One quiz question as students see it, up to the point where they would answer. Shared
// by the quiz runner and the teacher's preview.
//
// A comprehension question starts with its material only. The question text and image are
// not rendered at all until `revealed`, so neither the eye nor a screen reader meets them
// early. (They are in the page's data: the reveal is presentation, not protection.)

const CARD = cardVariants({ pad: "compact" });

export function QuestionPresentation({
  question,
  revealed,
  onReveal,
  loadAudio,
}: {
  question: ResolvedQuizQuestion;
  /** Ignored for a question without material, which is always visible. */
  revealed: boolean;
  onReveal: () => void;
  loadAudio: (questionId: string) => Promise<LoadAudioResult>;
}) {
  const { comprehension } = question;
  // Set by the button, so a question that comes back revealed takes no focus.
  const justRevealed = useRef(false);
  const questionCard = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!revealed || !justRevealed.current) return;
    justRevealed.current = false;
    questionCard.current?.focus();
  }, [revealed]);

  const heading = question.title ? (
    <h2 className="mb-2 text-lg font-semibold">{question.title}</h2>
  ) : null;
  const body = (
    <>
      {question.image ? <ContentImage image={question.image} /> : null}
      <MarkdownRenderer content={question.question} />
    </>
  );

  if (!comprehension) {
    return (
      <section className={CARD}>
        {heading}
        {body}
      </section>
    );
  }

  return (
    <>
      <section className={CARD} aria-label="Material">
        {heading}
        <ComprehensionMaterial
          comprehension={comprehension}
          loadAudio={() => loadAudio(question.id)}
        />
      </section>
      {revealed ? (
        <section
          ref={questionCard}
          tabIndex={-1}
          aria-label="Question"
          className={cn(CARD, "focus-visible:outline-2 focus-visible:outline-ring")}
        >
          {body}
        </section>
      ) : (
        <Button
          className="self-start"
          onClick={() => {
            justRevealed.current = true;
            onReveal();
          }}
        >
          Show question
        </Button>
      )}
    </>
  );
}
