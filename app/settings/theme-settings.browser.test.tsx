import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The Settings page's "Appearance" section: two radio rows — the colour theme
// and the festive theme — each preselected from the device's cookie; a pick
// switches the page at once (`<html data-theme>` / `<html data-festive>`) and
// stores it; a failed store says so and keeps the pick. The actions are mocked;
// their cookie handling lives in lib/theme-actions.unit.test.ts.

const actions = vi.hoisted(() => ({
  setThemeAction: vi.fn(),
  setFestiveThemeAction: vi.fn(),
}));
vi.mock("@/lib/theme-actions", () => actions);

import { ThemeSettings } from "./theme-settings";

beforeEach(() => {
  actions.setThemeAction.mockResolvedValue({ ok: true });
  actions.setFestiveThemeAction.mockResolvedValue({ ok: true });
});

afterEach(() => {
  document.documentElement.removeAttribute("data-theme");
  document.documentElement.removeAttribute("data-festive");
  actions.setThemeAction.mockReset();
  actions.setFestiveThemeAction.mockReset();
});

test("preselects the device's theme and offers all three", async () => {
  const screen = await render(<ThemeSettings initialTheme="system" initialFestive="none" />);
  await expect.element(screen.getByRole("radio", { name: "Same as device" })).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Light" })).not.toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Dark" })).not.toBeChecked();
  await expect.element(screen.getByRole("group", { name: "Colour theme" })).toBeVisible();
});

test("a pick applies at once and is stored", async () => {
  const screen = await render(<ThemeSettings initialTheme="light" initialFestive="none" />);
  await screen.getByRole("radio", { name: "Dark" }).click();
  await expect.element(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(actions.setThemeAction).toHaveBeenCalledExactlyOnceWith("dark");
  expect(actions.setFestiveThemeAction).not.toHaveBeenCalled();
});

test("a failed store keeps the pick and says so", async () => {
  actions.setThemeAction.mockRejectedValue(new Error("offline"));
  const screen = await render(<ThemeSettings initialTheme="light" initialFestive="none" />);
  await screen.getByRole("radio", { name: "Same as device" }).click();
  await expect.element(screen.getByText(/could not be saved right now/)).toBeVisible();
  await expect.element(screen.getByRole("radio", { name: "Same as device" })).toBeChecked();
  expect(document.documentElement.dataset.theme).toBe("system");
});

test("the festive row: preselected, applied at once, stored — the colour theme untouched", async () => {
  const screen = await render(<ThemeSettings initialTheme="dark" initialFestive="christmas" />);
  const group = screen.getByRole("group", { name: "Festive theme" });
  await expect.element(group).toBeVisible();
  await expect.element(screen.getByRole("radio", { name: "Christmas" })).toBeChecked();
  await screen.getByRole("radio", { name: "None" }).click();
  await expect.element(screen.getByRole("radio", { name: "None" })).toBeChecked();
  expect(document.documentElement.dataset.festive).toBe("none");
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(actions.setFestiveThemeAction).toHaveBeenCalledExactlyOnceWith("none");
  expect(actions.setThemeAction).not.toHaveBeenCalled();
});

test("a failed festive store keeps the pick and says so", async () => {
  actions.setFestiveThemeAction.mockRejectedValue(new Error("offline"));
  const screen = await render(<ThemeSettings initialTheme="light" initialFestive="none" />);
  await screen.getByRole("radio", { name: "Christmas" }).click();
  await expect.element(screen.getByText(/could not be saved right now/)).toBeVisible();
  expect(document.documentElement.dataset.festive).toBe("christmas");
});
