import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The Settings page's "Appearance" section: two radio rows — the colour theme
// and the festive theme (Automatic / Christmas / Off) — each preselected from
// the device's cookie; a pick switches the page at once (`<html data-theme>` /
// `<html data-festive>`, Automatic resolved by the server's date) and stores it;
// a failed store says so and keeps the pick. The actions are mocked; their
// cookie handling lives in lib/theme-actions.unit.test.ts.

// Inside the automatic window (a week before 1st Advent 2026 to 6 Jan) and outside it.
const IN_WINDOW = "2026-11-25";
const OFF_WINDOW = "2026-07-01";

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
  const screen = await render(
    <ThemeSettings initialTheme="system" initialFestive="none" today={IN_WINDOW} />,
  );
  await expect.element(screen.getByRole("radio", { name: "Same as device" })).toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Light" })).not.toBeChecked();
  await expect.element(screen.getByRole("radio", { name: "Dark" })).not.toBeChecked();
  await expect.element(screen.getByRole("group", { name: "Colour theme" })).toBeVisible();
});

test("a pick applies at once and is stored", async () => {
  const screen = await render(
    <ThemeSettings initialTheme="light" initialFestive="none" today={IN_WINDOW} />,
  );
  await screen.getByRole("radio", { name: "Dark" }).click();
  await expect.element(screen.getByRole("radio", { name: "Dark" })).toBeChecked();
  expect(document.documentElement.dataset.theme).toBe("dark");
  expect(actions.setThemeAction).toHaveBeenCalledExactlyOnceWith("dark");
  expect(actions.setFestiveThemeAction).not.toHaveBeenCalled();
});

test("a failed store keeps the pick and says so", async () => {
  actions.setThemeAction.mockRejectedValue(new Error("offline"));
  const screen = await render(
    <ThemeSettings initialTheme="light" initialFestive="none" today={IN_WINDOW} />,
  );
  await screen.getByRole("radio", { name: "Same as device" }).click();
  await expect.element(screen.getByText(/could not be saved right now/)).toBeVisible();
  await expect.element(screen.getByRole("radio", { name: "Same as device" })).toBeChecked();
  expect(document.documentElement.dataset.theme).toBe("system");
});

test("the festive row: preselected, applied at once, stored — the colour theme untouched", async () => {
  const screen = await render(
    <ThemeSettings initialTheme="dark" initialFestive="christmas" today={IN_WINDOW} />,
  );
  const group = screen.getByRole("group", { name: "Festive theme" });
  await expect.element(group).toBeVisible();
  await expect.element(screen.getByRole("radio", { name: "Christmas" })).toBeChecked();
  await screen.getByRole("radio", { name: "Off" }).click();
  await expect.element(screen.getByRole("radio", { name: "Off" })).toBeChecked();
  expect(document.documentElement.dataset.festive).toBe("none");
  expect(document.documentElement.dataset.theme).toBeUndefined();
  expect(actions.setFestiveThemeAction).toHaveBeenCalledExactlyOnceWith("none");
  expect(actions.setThemeAction).not.toHaveBeenCalled();
});

test("Automatic shows Christmas inside its window", async () => {
  const screen = await render(
    <ThemeSettings initialTheme="light" initialFestive="none" today={IN_WINDOW} />,
  );
  await screen.getByRole("radio", { name: "Automatic" }).click();
  expect(document.documentElement.dataset.festive).toBe("christmas");
  expect(actions.setFestiveThemeAction).toHaveBeenLastCalledWith("auto");
  await expect
    .element(screen.getByText(/Automatic shows Christmas now, until Wed 6 Jan\./))
    .toBeVisible();
});

test("Automatic shows nothing outside its window; Christmas shows all year", async () => {
  const screen = await render(
    <ThemeSettings initialTheme="light" initialFestive="none" today={OFF_WINDOW} />,
  );
  await screen.getByRole("radio", { name: "Automatic" }).click();
  expect(document.documentElement.dataset.festive).toBe("none");
  await expect
    .element(screen.getByText(/from Sun 22 Nov, a week before Advent, to Wed 6 Jan\./))
    .toBeVisible();
  await screen.getByRole("radio", { name: "Christmas" }).click();
  expect(document.documentElement.dataset.festive).toBe("christmas");
});

test("a failed festive store keeps the pick and says so", async () => {
  actions.setFestiveThemeAction.mockRejectedValue(new Error("offline"));
  const screen = await render(
    <ThemeSettings initialTheme="light" initialFestive="none" today={IN_WINDOW} />,
  );
  await screen.getByRole("radio", { name: "Christmas" }).click();
  await expect.element(screen.getByText(/could not be saved right now/)).toBeVisible();
  expect(document.documentElement.dataset.festive).toBe("christmas");
});
