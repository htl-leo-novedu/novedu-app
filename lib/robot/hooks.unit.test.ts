import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Keeps the activity removable: docs/robot.md names every file outside this folder that
// imports from it.
it("is imported only by the files docs/robot.md lists", () => {
  const files = execFileSync(
    "git",
    [
      "grep",
      "--untracked",
      "-lE",
      "lib/robot/|/robot/(activity|core|server|session|ui)/",
      "--",
      "*.ts",
      "*.tsx",
    ],
    { encoding: "utf8" },
  )
    .split("\n")
    .filter((file) => file && !file.startsWith("lib/robot/"));
  const doc = readFileSync("docs/robot.md", "utf8");
  expect(files.filter((file) => !doc.includes(`\`${file}\``))).toEqual([]);
  expect(files.length).toBeGreaterThan(5);
});
