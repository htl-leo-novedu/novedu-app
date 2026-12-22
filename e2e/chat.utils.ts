import { expect, type Page } from "@playwright/test";

// The one send-a-message-and-wait-for-the-reply sequence the chat specs share.
// Every module's chat is the same `NoveduChat` (docs/chat.md), so the testids and
// the wait shape are identical across tutor, quiz discussion and writing. The
// helper proves that ONE more reply arrived, finished, has text and brought no
// error; a spec that cares about the content asserts it afterwards.

export async function sendAndExpectReply(
  page: Page,
  options: { message?: string; timeout?: number } = {},
): Promise<void> {
  const message = options.message ?? "Hi!";
  const timeout = options.timeout ?? 90_000;
  const replies = page.getByTestId("chat-assistant-message");

  const input = page.getByTestId("chat-input");
  await expect(input).toBeVisible();
  const before = await replies.count();
  await input.fill(message);
  await page.getByTestId("chat-send").click();

  await expect(page.getByTestId("chat-user-message").last()).toContainText(message);
  await expect(replies).toHaveCount(before + 1, { timeout });
  await expect(page.getByTestId("chat-generating-note")).toHaveCount(0, { timeout });
  await expect(replies.last()).not.toHaveText("");
  await expect(page.getByTestId("chat-error")).toHaveCount(0);
}
