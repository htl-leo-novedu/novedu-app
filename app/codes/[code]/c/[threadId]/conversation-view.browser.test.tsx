import type { UIMessage } from "ai";
import { expect, test } from "vitest";
import { render } from "vitest-browser-react";
import { ConversationView } from "@/app/codes/[code]/c/[threadId]/conversation-view";

// The teacher's read-only transcript on the chat's own `ChatMessage`: the stored
// messages render as in the live chat, with nothing to type into.

const PHOTO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const MESSAGES: UIMessage[] = [
  {
    id: "m1",
    role: "user",
    parts: [
      { type: "file", mediaType: "image/png", url: PHOTO },
      { type: "text", text: "Is **this** right?" },
    ],
  },
  {
    id: "m2",
    role: "assistant",
    parts: [
      { type: "tool-board", toolCallId: "t1", state: "output-available", input: {}, output: {} },
      { type: "text", text: "## Well done" },
    ],
  },
];

test("shows the student's text and photo as sent and the reply as Markdown", async () => {
  const screen = await render(<ConversationView messages={MESSAGES} />);
  await expect.element(screen.getByText("Is **this** right?")).toBeVisible();
  await expect.element(screen.getByTestId("chat-user-photo")).toHaveAttribute("src", PHOTO);
  await expect.element(screen.getByRole("heading", { name: "Well done" })).toBeVisible();
});

test("is read-only: renders no chat input", async () => {
  const screen = await render(<ConversationView messages={MESSAGES} />);
  expect(screen.getByRole("textbox").query()).toBeNull();
});
