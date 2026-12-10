import { beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The Settings page's "Chat" section: the "New chat (preview)" switch saves at
// once and rolls back with a message when the save fails.

const updateUserSettings = vi.hoisted(() => vi.fn());
vi.mock("@/lib/user-settings-actions", () => ({ updateUserSettings }));

import { NewChatSettings } from "./new-chat-settings";

beforeEach(() => {
  updateUserSettings.mockReset();
  updateUserSettings.mockResolvedValue({ ok: true });
});

test("the switch reflects the setting, explains it, and saves a flip", async () => {
  const screen = await render(<NewChatSettings initialNewChat={false} />);
  const toggle = screen.getByRole("switch", { name: "New chat (preview)" });
  await expect.element(toggle).toHaveAttribute("aria-checked", "false");
  await expect.element(toggle).toHaveAccessibleDescription(/starts a new conversation/);

  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-checked", "true");
  expect(updateUserSettings).toHaveBeenCalledExactlyOnceWith({ newChat: true });
});

test("a failed save rolls the switch back and says why", async () => {
  updateUserSettings.mockResolvedValue({ ok: false, message: "Could not save." });
  const screen = await render(<NewChatSettings initialNewChat />);
  const toggle = screen.getByRole("switch");
  await toggle.click();
  await expect.element(screen.getByText("Could not save.")).toBeVisible();
  await expect.element(toggle).toHaveAttribute("aria-checked", "true");
});
