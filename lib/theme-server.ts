import { cookies } from "next/headers";
import { todayLocal } from "@/lib/achievements/time";
import {
  FESTIVE_COOKIE,
  type FestiveTheme,
  parseFestiveTheme,
  parseTheme,
  type ShownFestiveTheme,
  shownFestiveTheme,
  THEME_COOKIE,
  type Theme,
} from "@/lib/theme";

// The server side of the colour theme and the festive theme (lib/theme.ts):
// which ones this request's device chose. The root layout renders them as
// `<html data-theme data-festive>` (the festive choice resolved for today); the
// Settings page preselects the stored choices.

export async function getTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

/** The device's stored festive choice. */
export async function getFestiveTheme(): Promise<FestiveTheme> {
  return parseFestiveTheme((await cookies()).get(FESTIVE_COOKIE)?.value);
}

/** The festive theme to render now: `auto` resolved by the Vienna date. */
export async function getShownFestiveTheme(now: Date = new Date()): Promise<ShownFestiveTheme> {
  return shownFestiveTheme(await getFestiveTheme(), todayLocal(now));
}
