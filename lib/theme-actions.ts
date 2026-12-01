"use server";

import { cookies } from "next/headers";
import { FESTIVE_COOKIE, parseFestiveTheme, parseTheme, THEME_COOKIE } from "@/lib/theme";

// The Settings page's Appearance choices (lib/theme.ts). Ungated on purpose:
// they only store display preferences for this device — no user id, no
// database. An unknown value is stored as the default. No type re-exports here:
// a `"use server"` module may export async functions only.

const COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax",
  path: "/",
  maxAge: 60 * 60 * 24 * 365,
} as const;

export async function setThemeAction(theme: unknown): Promise<{ ok: true }> {
  (await cookies()).set(THEME_COOKIE, parseTheme(theme), COOKIE_OPTIONS);
  return { ok: true };
}

export async function setFestiveThemeAction(festive: unknown): Promise<{ ok: true }> {
  (await cookies()).set(FESTIVE_COOKIE, parseFestiveTheme(festive), COOKIE_OPTIONS);
  return { ok: true };
}
