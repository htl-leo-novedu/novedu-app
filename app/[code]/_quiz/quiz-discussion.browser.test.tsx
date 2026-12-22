import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The quiz's per-question discussion: what it opens with. The chat itself has its own
// suite (components/chat/novedu-chat.browser.test.tsx).

vi.mock("@/lib/report-actions", () => ({
  submitChatReport: vi.fn(),
  submitQuizReport: vi.fn(),
  submitProblemReport: vi.fn(),
}));

import { openingMessages, QuizDiscussion } from "@/app/[code]/_quiz/quiz-discussion";

const PHOTO = "data:image/png;base64,iVBORw0KGgo=";

test("opens with the question, the answer with its photo, and the verdict", async () => {
  const screen = await render(
    <QuizDiscussion
      threadId="0f8fad5b-d9cb-469f-a165-70867728950e"
      headers={{ "x-code": "a1b2c3d4e5", "x-thread-token": "deadbeef" }}
      initialMessages={openingMessages({
        question: "What is a **prime**?",
        answer: "A number",
        images: [PHOTO],
        result: "partial",
        feedback: "Say which divisors it has.",
      })}
    />,
  );

  const replies = screen.getByTestId("chat-assistant-message");
  await expect.element(replies.nth(0)).toMatchTextContent("What is a prime?");
  await expect.element(screen.getByTestId("chat-user-message")).toMatchTextContent("A number");
  await expect.element(screen.getByTestId("chat-user-photo")).toHaveAttribute("src", PHOTO);
  await expect
    .element(replies.nth(1))
    .toMatchTextContent("Your answer is partly correct. Say which divisors it has.");
  await expect.element(screen.getByTestId("chat-input")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Report" })).toBeVisible();
});

test("a photo-only answer has no empty text part", () => {
  const [, answer] = openingMessages({
    question: "Q",
    answer: "",
    images: ["data:image/jpeg;base64,AAAA"],
    result: "correct",
    feedback: "",
  });
  expect(answer?.parts).toEqual([
    { type: "file", mediaType: "image/jpeg", url: "data:image/jpeg;base64,AAAA" },
  ]);
});
