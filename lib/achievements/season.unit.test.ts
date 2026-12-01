import { describe, expect, it } from "vitest";
import type { UsageDay } from "./derive";
import {
  adventDaysOf,
  adventSeason,
  adventSundayOf,
  adventSundays,
  adventWeekOf,
  adventYearOf,
  cookieJar,
  festiveSeasonOf,
  festiveWindowOf,
  firstAdventSunday,
  firstCandleOn,
  fourCandles,
} from "./season";

// The Advent season (docs/home.md, "Advent"): every date is computed per year
// from the rule "the Sunday on or before 3 December", so nothing is pinned to
// one year's calendar.

const day = (date: string, activeHours = 1): UsageDay => ({
  date,
  activeHours,
  userMessages: 0,
  quizAnswers: 0,
  writingSaves: 0,
  codingRequests: 0,
  codingHours: 0,
  boardDrawings: 0,
});

describe("Advent dates, for any year", () => {
  it.each([
    [2024, "2024-12-01"],
    [2025, "2025-11-30"],
    [2026, "2026-11-29"],
    [2027, "2027-11-28"],
    [2028, "2028-12-03"], // 3 December is itself a Sunday
    [2029, "2029-12-02"],
    [2030, "2030-12-01"],
    [2031, "2031-11-30"],
    [2032, "2032-11-28"], // a leap year
  ])("the first Sunday of Advent %i is %s", (year, sunday) => {
    expect(firstAdventSunday(year)).toBe(sunday);
  });

  it("lists the four Sundays a week apart and names each", () => {
    expect(adventSundays(2026)).toEqual(["2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20"]);
    expect(adventSundays(2028)).toEqual(["2028-12-03", "2028-12-10", "2028-12-17", "2028-12-24"]);
    expect(adventSundayOf("2026-12-13")).toBe(3);
    expect(adventSundayOf("2026-12-14")).toBeUndefined();
    expect(adventSundayOf("2026-11-22")).toBeUndefined();
  });

  it("Advent runs from its first Sunday to 24 December, in four Sunday-started weeks", () => {
    expect(adventYearOf("2026-11-28")).toBeUndefined();
    expect(adventYearOf("2026-11-29")).toBe(2026);
    expect(adventYearOf("2026-12-24")).toBe(2026);
    expect(adventYearOf("2026-12-25")).toBeUndefined();
    expect(adventWeekOf("2026-11-29")).toBe(1);
    expect(adventWeekOf("2026-12-05")).toBe(1);
    expect(adventWeekOf("2026-12-06")).toBe(2);
    expect(adventWeekOf("2026-12-24")).toBe(4);
    expect(adventDaysOf(2026)).toBe(26);
    expect(adventDaysOf(2028)).toBe(22);
    expect(adventDaysOf(2027)).toBe(27);
  });

  it("the season runs from the first Sunday of Advent to 6 January", () => {
    expect(festiveSeasonOf("2026-11-28")).toBeUndefined();
    expect(festiveSeasonOf("2026-11-29")).toBe(2026);
    expect(festiveSeasonOf("2026-12-31")).toBe(2026);
    expect(festiveSeasonOf("2027-01-06")).toBe(2026);
    expect(festiveSeasonOf("2027-01-07")).toBeUndefined();
    expect(festiveSeasonOf("2027-07-01")).toBeUndefined();
  });
});

describe("festiveWindowOf (the automatic festive theme)", () => {
  it("runs from a week before the first Sunday of Advent to 6 January", () => {
    expect(festiveWindowOf("2026-11-21")).toEqual({
      start: "2026-11-22",
      end: "2027-01-06",
      active: false,
    });
    expect(festiveWindowOf("2026-11-22").active).toBe(true);
    expect(festiveWindowOf("2026-12-31").active).toBe(true);
    expect(festiveWindowOf("2027-01-06")).toEqual({
      start: "2026-11-22",
      end: "2027-01-06",
      active: true,
    });
    expect(festiveWindowOf("2027-01-07")).toEqual({
      start: "2027-11-21",
      end: "2028-01-06",
      active: false,
    });
    // 2028: the first Sunday of Advent is 3 December, so the window opens 26 November.
    expect(festiveWindowOf("2028-08-15").start).toBe("2028-11-26");
  });
});

describe("adventSeason (the start page's card)", () => {
  const usage = [
    day("2026-11-20"), // before Advent: no bauble
    day("2026-11-30"),
    day("2026-12-01"),
    day("2026-12-02", 0), // no active hour: not a day
    day("2026-12-08"),
    day("2026-12-25"), // Christmas Day: a cookie, never a bauble
  ];

  it("hangs one bauble per active Advent day and bakes one cookie per active December day", () => {
    const season = adventSeason(usage, 2026, "2026-12-26");
    expect(season.ornaments).toEqual(["2026-11-30", "2026-12-01", "2026-12-08"]);
    expect(season.adventDays).toBe(26);
    expect(season.cookies).toBe(3);
  });

  it("gives the cookie jar one slot per December day: baked, missed or ahead", () => {
    const { cookieSlots } = adventSeason(usage, 2026, "2026-12-09");
    expect(cookieSlots).toHaveLength(31);
    expect(cookieSlots.slice(0, 9)).toEqual([
      "baked", // 1 Dec
      "missed", // 2 Dec: no active hour
      "missed",
      "missed",
      "missed",
      "missed",
      "missed",
      "baked", // 8 Dec
      "ahead", // 9 Dec, today: still to come
    ]);
    expect(cookieSlots[20]).toBe("ahead"); // 21 Dec
    expect(cookieSlots[24]).toBe("baked"); // 25 Dec: a cookie, never a bauble
  });

  it("lights a week's candle on activity, stands it once its Sunday came", () => {
    expect(adventSeason(usage, 2026, "2026-12-10").candles).toEqual([
      "lit",
      "lit",
      "upcoming",
      "upcoming",
    ]);
    expect(adventSeason(usage, 2026, "2026-12-21").candles).toEqual([
      "lit",
      "lit",
      "unlit",
      "unlit",
    ]);
  });
});

describe("the Advent badges' facts", () => {
  it("First Candle: the first active day in any first Advent week", () => {
    expect(firstCandleOn([day("2026-12-07"), day("2027-11-30")])).toBe("2027-11-30");
    expect(firstCandleOn([day("2026-12-07")])).toBeUndefined();
  });

  it("Four Candles: all four weeks of ONE Advent, dated to the fourth week", () => {
    const split = [
      day("2026-11-30"),
      day("2026-12-07"),
      day("2026-12-14"),
      day("2027-12-20"), // week four, but of another year
    ];
    expect(fourCandles(split)).toEqual({ qualifiedOn: undefined, best: 3 });
    const whole = [...split, day("2026-12-22"), day("2026-12-23")];
    expect(fourCandles(whole)).toEqual({ qualifiedOn: "2026-12-22", best: 4 });
  });

  it("Cookie Jar: n active days of one December, the earliest December to get there", () => {
    const usage = [
      ...["01", "02", "03", "04"].map((d) => day(`2025-12-${d}`)),
      ...["01", "03", "05", "07", "09"].map((d) => day(`2026-12-${d}`)),
      day("2026-11-30"), // not December
    ];
    expect(cookieJar(usage, 5)).toEqual({ qualifiedOn: "2026-12-09", best: 5 });
    expect(cookieJar(usage, 10)).toEqual({ qualifiedOn: undefined, best: 5 });
  });
});
