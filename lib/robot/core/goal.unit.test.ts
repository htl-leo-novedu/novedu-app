import { describe, expect, it } from "vitest";
import type { Goal } from "../activity/schema";
import { parseDrive } from "./commands";
import { checkGoals, randomTagCode } from "./goal";

const GOALS: Goal[] = [{ file: "codes.json", array_contains: ["$tags.A", "$tags.B", 7] }];
const check = async (content: string | null) => {
  const [result] = await checkGoals(GOALS, { A: "AAA", B: "BBB" }, async () => content);
  return result;
};

describe("checkGoals", () => {
  it("passes with all values in any order", async () => {
    expect((await check('["BBB", "7", "AAA", "more"]'))?.passed).toBe(true);
  });

  it.each([
    [null, "does not exist"],
    ["AAA BBB 7", "not valid JSON"],
    ['{"A": "AAA"}', "not an array"],
    ['["AAA", "BB"]', "1 of 3"],
  ])("fails for %s and says why", async (content, why) => {
    const result = await check(content);
    expect(result?.passed).toBe(false);
    expect(result?.detail).toContain(why);
    expect(result?.detail).not.toContain("BBB");
  });

  it("makes different codes", () => {
    expect(new Set(Array.from({ length: 50 }, () => randomTagCode())).size).toBe(50);
  });
});

describe("parseDrive", () => {
  it("reads metres and options in any order", () => {
    expect(parseDrive(["--steer", "-20", "3.5"])).toEqual({ metres: 3.5, steer: -20, speed: 1 });
    expect(parseDrive(["-2", "--speed=0.5"])).toEqual({ metres: -2, steer: 0, speed: 0.5 });
  });

  it.each([
    [[]],
    [["abc"]],
    [["5", "6"]],
    [["5", "--steer", "45"]],
    [["5", "--steer"]],
    [["5", "--speed", "-1"]],
  ])("explains %j", (args) => {
    expect(parseDrive(args)).toBeTypeOf("string");
  });
});
