import { cookies } from "next/headers";
import {
  FESTIVE_COOKIE,
  type FestiveTheme,
  parseFestiveTheme,
  parseTheme,
  THEME_COOKIE,
  type Theme,
} from "@/lib/theme";

// The server side of the colour theme and the festive theme (lib/theme.ts):
// which ones this request's device chose. The root layout renders them as
// `<html data-theme data-festive>`; the Settings page preselects them.

export async function getTheme(): Promise<Theme> {
  return parseTheme((await cookies()).get(THEME_COOKIE)?.value);
}

export async function getFestiveTheme(): Promise<FestiveTheme> {
  return parseFestiveTheme((await cookies()).get(FESTIVE_COOKIE)?.value);
}
