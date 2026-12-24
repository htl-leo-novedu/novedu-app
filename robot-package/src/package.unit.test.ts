import { readFileSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { expect, it } from "vitest";
import app from "@/package.json";
import robot from "../package.json";
import { generate } from "../scripts/generate.mjs";

it("has an up-to-date on-robot.generated.ts (npm run generate:robot)", async () => {
  expect(await readFile("robot-package/src/on-robot.generated.ts", "utf8")).toBe(generate());
});

it("uses the same physics engine as the app", () => {
  const name = "@dimforge/rapier3d-compat";
  const installed = readFileSync(`node_modules/${name}/package.json`, "utf8");
  const { version } = JSON.parse(installed) as { version: string };
  expect(robot.dependencies[name]).toBe(version);
  expect(app.dependencies[name].replace("^", "")).toBe(version);
});

it("imports nothing from Novedu", async () => {
  const files = (await readdir("robot-package/src", { recursive: true })).filter(
    (file) => file.endsWith(".ts") && !file.endsWith(".test.ts"),
  );
  const imports = files.flatMap((file) =>
    [
      ...readFileSync(`robot-package/src/${file}`, "utf8").matchAll(
        /^(?:import|export)\b[^;]*?\bfrom "([^"]+)"/gm,
      ),
    ].map((match) => match[1] ?? ""),
  );
  expect(imports.length).toBeGreaterThan(5);
  const foreign = (path: string) =>
    path !== "@dimforge/rapier3d-compat" && !/^\.{1,2}\/(?!\.\.)/.test(path);
  expect(imports.filter(foreign)).toEqual([]);
});
