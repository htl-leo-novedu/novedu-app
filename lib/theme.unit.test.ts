import { expect, it, vi } from "vitest";

// The theme cookies' parsers and their server reads: anything but the three
// themes — a missing cookie included — reads as "system"; anything but the
// festive themes reads as "none".

const get = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => ({ get }) }));

import {
  DEFAULT_FESTIVE_THEME,
  DEFAULT_THEME,
  FESTIVE_COOKIE,
  FESTIVE_THEMES,
  parseFestiveTheme,
  parseTheme,
  THEME_COOKIE,
  THEME_SCRIPT,
  THEMES,
} from "./theme";
import { getFestiveTheme, getTheme } from "./theme-server";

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

it("parses the festive theme and defaults everything else to none", () => {
  expect(DEFAULT_FESTIVE_THEME).toBe("none");
  for (const festive of FESTIVE_THEMES) expect(parseFestiveTheme(festive)).toBe(festive);
  for (const junk of ["", "Christmas", "halloween", null, undefined, 1]) {
    expect(parseFestiveTheme(junk)).toBe("none");
  }
});

it("reads the device's festive cookie", async () => {
  get.mockReturnValueOnce({ value: "christmas" });
  await expect(getFestiveTheme()).resolves.toBe("christmas");
  expect(get).toHaveBeenCalledWith(FESTIVE_COOKIE);
  get.mockReturnValueOnce(undefined);
  await expect(getFestiveTheme()).resolves.toBe("none");
  get.mockReturnValueOnce({ value: "easter" });
  await expect(getFestiveTheme()).resolves.toBe("none");
});
