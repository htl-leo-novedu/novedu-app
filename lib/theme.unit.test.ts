import { expect, it, vi } from "vitest";

// The theme cookies' parsers and their server reads: anything but the three
// themes — a missing cookie included — reads as "system"; anything but the
// festive themes reads as "auto", which resolves by the date.

const get = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ get }) }));

import {
  DEFAULT_FESTIVE_THEME,
  DEFAULT_THEME,
  FESTIVE_COOKIE,
  FESTIVE_THEMES,
  parseFestiveTheme,
  parseTheme,
  shownFestiveTheme,
  THEME_COOKIE,
  THEME_SCRIPT,
  THEMES,
} from "./theme";
import { getFestiveTheme, getShownFestiveTheme, getTheme } from "./theme-server";

it("parses the three themes and defaults everything else to system", () => {
  expect(DEFAULT_THEME).toBe("system");
  for (const theme of THEMES) expect(parseTheme(theme)).toBe(theme);
  for (const junk of ["", "Dark", "sepia", null, undefined, 1]) {
    expect(parseTheme(junk)).toBe("system");
  }
});

it("reads the device's cookie", async () => {
  get.mockReturnValueOnce({ value: "dark" });
  await expect(getTheme()).resolves.toBe("dark");
  expect(get).toHaveBeenCalledWith(THEME_COOKIE);
  get.mockReturnValueOnce(undefined);
  await expect(getTheme()).resolves.toBe("system");
  get.mockReturnValueOnce({ value: "nonsense" });
  await expect(getTheme()).resolves.toBe("system");
});

it("the pre-paint script is a static constant with no interpolation hole", () => {
  expect(THEME_SCRIPT).not.toMatch(/\$\{|<\/script/i);
});

it("parses the festive theme and defaults everything else to automatic", () => {
  expect(DEFAULT_FESTIVE_THEME).toBe("auto");
  expect(FESTIVE_THEMES).toEqual(["auto", "christmas", "none"]);
  for (const festive of FESTIVE_THEMES) expect(parseFestiveTheme(festive)).toBe(festive);
  for (const junk of ["", "Christmas", "halloween", null, undefined, 1]) {
    expect(parseFestiveTheme(junk)).toBe("auto");
  }
});

it("resolves Automatic by the date; Christmas and Off ignore it", () => {
  // 1st Advent 2026 is 29 Nov: Automatic runs from Sun 22 Nov 2026 to 6 Jan 2027.
  expect(shownFestiveTheme("auto", "2026-11-21")).toBe("none");
  expect(shownFestiveTheme("auto", "2026-11-22")).toBe("christmas");
  expect(shownFestiveTheme("auto", "2027-01-06")).toBe("christmas");
  expect(shownFestiveTheme("auto", "2027-01-07")).toBe("none");
  expect(shownFestiveTheme("christmas", "2027-07-01")).toBe("christmas");
  expect(shownFestiveTheme("none", "2026-12-24")).toBe("none");
});

it("reads the device's festive cookie and resolves it for the Vienna date", async () => {
  get.mockReturnValueOnce({ value: "christmas" });
  await expect(getFestiveTheme()).resolves.toBe("christmas");
  expect(get).toHaveBeenCalledWith(FESTIVE_COOKIE);
  get.mockReturnValueOnce(undefined);
  await expect(getFestiveTheme()).resolves.toBe("auto");
  get.mockReturnValueOnce({ value: "easter" });
  await expect(getFestiveTheme()).resolves.toBe("auto");
  // No cookie = Automatic: on at 23:30 UTC on 21 Nov (already 22 Nov in Vienna), off in July.
  get.mockReturnValueOnce(undefined);
  await expect(getShownFestiveTheme(new Date("2026-11-21T23:30:00Z"))).resolves.toBe("christmas");
  get.mockReturnValueOnce(undefined);
  await expect(getShownFestiveTheme(new Date("2026-07-01T10:00:00Z"))).resolves.toBe("none");
});
