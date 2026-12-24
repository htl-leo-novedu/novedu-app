import { describe, expect, it } from "vitest";
import type { Goal } from "../activity/schema";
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

  it("speaks of one value in the singular", async () => {
    const one: Goal[] = [{ file: "code.json", array_contains: ["$tags.A"] }];
    const [result] = await checkGoals(one, { A: "AAA" }, async () => "[]");
    expect(result?.label).toBe("code.json is a JSON array with the value");
    expect(result?.detail).toBe("0 of 1 value is correct.");
  });

  it("makes different codes", () => {
    expect(new Set(Array.from({ length: 50 }, () => randomTagCode())).size).toBe(50);
  });
});
