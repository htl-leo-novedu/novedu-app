"use client";

import type { ExampleQuestion } from "@/lib/tutors";

/**
 * The tutor's example questions on its welcome screen (both chats): a click hands
 * the full question to `onPick`, which fills the chat input.
 */
export function ExampleQuestions({
  questions,
  onPick,
}: {
  questions: ExampleQuestion[];
  onPick: (question: string) => void;
}) {
  if (questions.length === 0) return null;
  return (
    <ul className="mx-auto mt-4 flex max-w-xl flex-wrap justify-center gap-1.5">
      {questions.map((q) => (
        // Titles alone are not guaranteed unique; the question text is part of the
        // key. The list is static, so content keys are safe.
        <li key={`${q.title}\n${q.question}`}>
          <button
            type="button"
            className="cursor-pointer rounded-lg border border-foreground/15 px-3.5 py-1.5 text-sm text-foreground/70 transition-colors hover:bg-foreground/5 hover:text-foreground"
            title={q.question}
            onClick={() => onPick(q.question)}
          >
            {q.title}
          </button>
        </li>
      ))}
    </ul>
  );
}
