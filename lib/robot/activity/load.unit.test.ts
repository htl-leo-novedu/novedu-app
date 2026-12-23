import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadAndCheckRobot } from "./load";

const EXAMPLE = readFileSync("lib/robot/example/collect-the-codes.yaml", "utf8");
const check = (text: string) =>
  loadAndCheckRobot("https://example.com/robot.yaml", async () => ({
    ok: true,
    status: 200,
    text: async () => text,
  }));

describe("loadAndCheckRobot", () => {
  it("accepts the example", async () => {
    expect(await check(EXAMPLE)).toMatchObject({
      ok: true,
      robotId: "collect-the-codes",
      title: "Collect the codes",
      provider: "OpenRouter",
      anonymous: true,
    });
  });

  it.each([
    ["a tag inside a box", "A: [3, 25]", "A: [15, 25]", "inside a box"],
    ["a tag outside of the site", "A: [3, 25]", "A: [3, 45]", "outside of the site"],
    ["a box on the base", "from: [14, 23]", "from: [1, 1]", "on the base"],
    ["an unknown tag in the goal", "$tags.C]", "$tags.X]", 'no tag "X"'],
    ["the mission as a file", "AGENTS.md: |", "MISSION.md: |", "becomes this file"],
    ["a path out of the home directory", "scripts/goto.sh: |", "../goto.sh: |", "relative path"],
  ])("rejects %s", async (_name, from, to, message) => {
    const result = await check(EXAMPLE.replace(from, to));
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result)).toContain(message.replaceAll('"', '\\"'));
  });
});
