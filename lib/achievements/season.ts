// The Advent season on the start page (docs/home.md, "Advent"). Pure — no
// database, no clock of its own; every date is a Vienna-local `LocalDate`.
//
// - **Advent** of a year runs from its first Sunday of Advent (the fourth
//   Sunday before Christmas: the Sunday on or before 3 December) to 24 December.
//   Its four weeks each start on a Sunday; the fourth ends on 24 December.
// - **The season** — when the start page shows the tree, the doors and the
//   cookie jar — runs from the first Sunday of Advent to 6 January of the next
//   year.
// - Christmas Day, St Stephen's Day and the holidays after them are never
//   rewarded: the tree and the candles count Advent days only.

import { activeDays, type UsageDay } from "./derive";
import { addDays, dayOfMonth, type LocalDate, monthOf, weekdayOf } from "./time";

/** The four Advent weeks. */
export const ADVENT_WEEKS = 4;

/** The days of December that are calendar doors. */
export const ADVENT_DOORS = 24;

/** The Vienna-local first Sunday of Advent of `year`. */
export function firstAdventSunday(year: number): LocalDate {
  const third = `${year}-12-03`;
  // weekdayOf: Monday = 0 … Sunday = 6 (ISO order).
  return addDays(third, -((weekdayOf(third) + 1) % 7));
}

/** The four Sundays of Advent of `year`, in order. */
export function adventSundays(year: number): LocalDate[] {
  const first = firstAdventSunday(year);
  return Array.from({ length: ADVENT_WEEKS }, (_, i) => addDays(first, 7 * i));
}

/** Which Advent Sunday (1–4) `date` is, or undefined. */
export function adventSundayOf(date: LocalDate): number | undefined {
  const index = adventSundays(Number(date.slice(0, 4))).indexOf(date);
  return index === -1 ? undefined : index + 1;
}

/** Christmas Eve of `year`, the last day of Advent. */
export function christmasEve(year: number): LocalDate {
  return `${year}-12-24`;
}

/** The year whose Advent `date` falls in, or undefined. */
export function adventYearOf(date: LocalDate): number | undefined {
  const year = Number(date.slice(0, 4));
  return date >= firstAdventSunday(year) && date <= christmasEve(year) ? year : undefined;
}

/** Advent week 1–4 of `date`, or undefined outside Advent. */
export function adventWeekOf(date: LocalDate): number | undefined {
  const year = adventYearOf(date);
  if (year === undefined) return undefined;
  const start = firstAdventSunday(year);
  let week = 1;
  while (week < ADVENT_WEEKS && date >= addDays(start, 7 * week)) week++;
  return week;
}

/** How many days before the first Sunday of Advent the automatic festive theme starts. */
export const FESTIVE_LEAD_DAYS = 7;

/** The last day of the festive window: Epiphany, 6 January. */
function epiphany(year: number): LocalDate {
  return `${year}-01-06`;
}

/**
 * The automatic festive theme's window around `today` — from a week before the
 * first Sunday of Advent to 6 January: the window `today` lies in (`active`), or
 * else the next one.
 */
export function festiveWindowOf(today: LocalDate): {
  start: LocalDate;
  end: LocalDate;
  active: boolean;
} {
  const year = Number(today.slice(0, 4));
  if (today <= epiphany(year)) {
    return {
      start: addDays(firstAdventSunday(year - 1), -FESTIVE_LEAD_DAYS),
      end: epiphany(year),
      active: true,
    };
  }
  const start = addDays(firstAdventSunday(year), -FESTIVE_LEAD_DAYS);
  return { start, end: epiphany(year + 1), active: today >= start };
}

/**
 * The Advent year whose season `today` belongs to (first Sunday of Advent to
 * 6 January), or undefined outside the season.
 */
export function festiveSeasonOf(today: LocalDate): number | undefined {
  const year = Number(today.slice(0, 4));
  if (today >= firstAdventSunday(year)) return year;
  if (monthOf(today) === 0 && dayOfMonth(today) <= 6) return year - 1;
  return undefined;
}

/** One Advent candle on the tree: its Sunday has not come yet, it has come, or the student was active that week. */
export type CandleState = "upcoming" | "unlit" | "lit";

/** What the start page's Advent card shows for one season. */
export interface AdventSeason {
  year: number;
  /** Active Advent days so far, ascending: one ornament each. */
  ornaments: LocalDate[];
  /** Advent days in total this year (22–28): the tree's slots. */
  adventDays: number;
  /** The tree's candles, Advent week 1–4. */
  candles: CandleState[];
  /** Active days in December of the season's year: the cookie jar. */
  cookies: number;
  /** The cookie jar's slots, one per December day 1–31. */
  cookieSlots: CookieSlot[];
}

/** One December day in the cookie jar: baked (active), missed (past, inactive) or ahead. */
export type CookieSlot = "baked" | "missed" | "ahead";

/** The Advent card's data for the season of `year`, as of `today`. */
export function adventSeason(
  usage: readonly UsageDay[],
  year: number,
  today: LocalDate,
): AdventSeason {
  const active = activeDays(usage).map((d) => d.date);
  const ornaments = active.filter((date) => adventYearOf(date) === year);
  const candles = adventSundays(year).map((sunday, i): CandleState => {
    if (ornaments.some((date) => adventWeekOf(date) === i + 1)) return "lit";
    return today >= sunday ? "unlit" : "upcoming";
  });
  const december = new Set(
    active.filter((date) => date.startsWith(`${year}-12-`)).map((date) => dayOfMonth(date)),
  );
  const cookieSlots = Array.from({ length: 31 }, (_, i): CookieSlot => {
    if (december.has(i + 1)) return "baked";
    const date = `${year}-12-${String(i + 1).padStart(2, "0")}`;
    return date < today ? "missed" : "ahead";
  });
  return {
    year,
    ornaments,
    adventDays: adventDaysOf(year),
    candles,
    cookies: december.size,
    cookieSlots,
  };
}

/** The number of days from the first Sunday of Advent to 24 December. */
export function adventDaysOf(year: number): number {
  let n = 0;
  for (let d = firstAdventSunday(year); d <= christmasEve(year); d = addDays(d, 1)) n++;
  return n;
}

// --- Advent badges -----------------------------------------------------------

/** The years with any Advent activity, ascending. */
function adventYears(active: readonly LocalDate[]): number[] {
  const years = new Set<number>();
  for (const date of active) {
    const year = adventYearOf(date);
    if (year !== undefined) years.add(year);
  }
  return [...years].sort((a, b) => a - b);
}

/** First Candle: the first active day in any year's first Advent week. */
export function firstCandleOn(usage: readonly UsageDay[]): LocalDate | undefined {
  return activeDays(usage)
    .map((d) => d.date)
    .find((date) => adventWeekOf(date) === 1);
}

/**
 * Four Candles: the earliest Advent with activity in all four weeks — dated to
 * its first active day of week four, when the fourth candle was lit. Also the
 * most weeks lit in any single Advent, for progress.
 */
export function fourCandles(usage: readonly UsageDay[]): {
  qualifiedOn: LocalDate | undefined;
  best: number;
} {
  const active = activeDays(usage).map((d) => d.date);
  let best = 0;
  for (const year of adventYears(active)) {
    const inAdvent = active.filter((date) => adventYearOf(date) === year);
    const lit = new Set(inAdvent.map((date) => adventWeekOf(date)));
    best = Math.max(best, lit.size);
    if (lit.size === ADVENT_WEEKS) {
      return { qualifiedOn: inAdvent.find((date) => adventWeekOf(date) === ADVENT_WEEKS), best };
    }
  }
  return { qualifiedOn: undefined, best };
}

/**
 * Cookie Jar n: the earliest date on which one December reached n active days,
 * else the most active days of any single December, for progress.
 */
export function cookieJar(
  usage: readonly UsageDay[],
  n: number,
): { qualifiedOn: LocalDate | undefined; best: number } {
  const byDecember = new Map<string, LocalDate[]>();
  for (const { date } of activeDays(usage)) {
    if (monthOf(date) !== 11) continue;
    const key = date.slice(0, 4);
    const list = byDecember.get(key);
    if (list) list.push(date);
    else byDecember.set(key, [date]);
  }
  let best = 0;
  let qualifiedOn: LocalDate | undefined;
  for (const dates of byDecember.values()) {
    best = Math.max(best, dates.length);
    const reached = dates[n - 1];
    if (reached !== undefined && (qualifiedOn === undefined || reached < qualifiedOn)) {
      qualifiedOn = reached;
    }
  }
  return { qualifiedOn, best };
}
