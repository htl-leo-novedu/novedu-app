import { describe, expect, it } from "vitest";
import { robotYaml, testRobot } from "../test-fixtures";
import { loadAndCheckRobot, parseRobot } from "./load";
import { robotPublic } from "./schema";

const check = (text: string) =>
  loadAndCheckRobot("https://example.com/robot.yaml", async () => ({
    ok: true,
    status: 200,
    text: async () => text,
  }));

const AREA = { from: [-5, -5], to: [15, 15] };

describe("loadAndCheckRobot", () => {
  it("accepts a valid activity, which is always anonymous", async () => {
    expect(await check(robotYaml())).toEqual({
      ok: true,
      robotId: "test-robot",
      title: "Test robot",
      model: "test-model",
      provider: "OpenRouter",
      anonymous: true,
      warnings: [],
    });
  });

  it.each([
    ["an unknown field", { missions: 3 }, "missions"],
    ["an unknown way to the robot", { robot_access: ["ssh"] }, "robot_access"],
    ["no way to the robot", { robot_access: [] }, "robot_access"],
    ["a way named twice", { robot_access: ["cli", "cli"] }, "only once"],
    ["no goal", { goal: [] }, "goal"],
    ["an endless mission", { mission_minutes: 61 }, "mission_minutes"],
    ["a site upside down", { world: { area: { from: [5, 5], to: [-5, -5] } } }, "lower left"],
    ["a huge site", { world: { area: { from: [-5, -5], to: [300, 5] } } }, "at most 200"],
    ["a site without room for the base", { world: { area: { from: [0, 0], to: [9, 9] } } }, "fit"],
    [
      "a box upside down",
      { world: { area: AREA, boxes: [{ from: [5, 5], to: [4, 4] }] } },
      "lower left",
    ],
    [
      "a box on the base",
      { world: { area: AREA, boxes: [{ from: [1, 1], to: [4, 4] }] } },
      "on the base",
    ],
    [
      "a box outside of the site",
      { world: { area: AREA, boxes: [{ from: [9, 9], to: [16, 16] }] } },
      "inside the site",
    ],
    ["a tag outside of the site", { world: { area: AREA, tags: { A: [0, 40] } } }, "outside"],
    [
      "a tag inside a box",
      { world: { area: AREA, boxes: [{ from: [3, 3], to: [5, 5] }], tags: { A: [4, 4] } } },
      "inside a box",
    ],
    [
      "a cylinder on the base",
      { world: { area: AREA, cylinders: [{ at: [3, 0], radius: 1.5 }] } },
      "on the base",
    ],
    [
      "a cylinder in a wall",
      { world: { area: AREA, cylinders: [{ at: [14, 5], radius: 2 }] } },
      "inside the site",
    ],
    [
      "a model without a body",
      { world: { area: AREA, models: [{ src: "a.glb", at: [5, 5] }] } },
      "either a `size` or a `radius`",
    ],
    [
      "a model with two bodies",
      { world: { area: AREA, models: [{ src: "a.glb", at: [5, 5], size: [1, 1], radius: 1 }] } },
      "either a `size` or a `radius`",
    ],
    [
      "a tag inside a model",
      {
        world: {
          area: AREA,
          models: [{ src: "a.glb", at: [8, 8], size: [6, 1], rotation: -45 }],
          tags: { A: [9.5, 9.5] },
        },
      },
      "inside a model",
    ],
    [
      "a hidden tag outside of the site",
      { world: { area: AREA, tags: { A: { at: [0, 40], hidden: true } } } },
      "outside",
    ],
    [
      "a billboard on the base",
      { world: { area: AREA, billboards: [{ at: [3, 0], text: "x" }] } },
      "on the base",
    ],
    [
      "a billboard without a text",
      { world: { area: AREA, billboards: [{ at: [5, 5], text: " " }] } },
      "text",
    ],
    [
      "a tag inside a billboard",
      {
        world: { area: AREA, billboards: [{ at: [6, 6], text: "x" }], tags: { A: [7, 6] } },
      },
      "inside a billboard",
    ],
    [
      "an unknown tag in the goal",
      { goal: [{ file: "a.json", array_contains: ["$tags.X"] }] },
      'no tag "X"',
    ],
    ["the mission as a file", { files: { "MISSION.md": "x" } }, "becomes this file"],
    ["a path out of the home directory", { files: { "../a.sh": "x" } }, "relative path"],
    ["an absolute path", { files: { "/etc/a": "x" } }, "relative path"],
    [
      "a goal file out of the home directory",
      { goal: [{ file: "a/../../b", array_contains: [1] }] },
      "relative path",
    ],
  ])("rejects %s", async (_name, fields, message) => {
    const result = await check(robotYaml(fields));
    expect(result).toMatchObject({ ok: false, errors: [{ code: "ROBOT_SCHEMA_ERROR" }] });
    expect(JSON.stringify(result)).toContain(message.replaceAll('"', '\\"'));
  });
});

it("lets obstacles touch the base, the walls and each other", async () => {
  const area = { from: [-5, -5], to: [9.3, 9.3] };
  const boxes = [
    { from: [2, -1.1], to: [2.7, 0.2] },
    { from: [2.7, 0.2], to: [9.3, 9.3] },
  ];
  const cylinders = [{ at: [-2.1, 0], radius: 0.1 }];
  expect(
    await check(robotYaml({ world: { area, boxes, cylinders, tags: { A: [0, 4] } } })),
  ).toEqual(expect.objectContaining({ ok: true }));
});

describe("models at an angle", () => {
  const world = (rotation: number) => ({
    world: {
      area: AREA,
      models: [{ src: "a.glb", at: [4, 4], size: [8, 1], rotation }],
      tags: { A: [6, 2] },
    },
  });

  it("may stand close to the base when they lie across", async () => {
    // From the upper left to the lower right: past the base, but over the tag.
    const across = JSON.stringify(await check(robotYaml(world(45))));
    expect(across).toContain("inside a model");
    expect(across).not.toContain("on the base");
    // From the lower left to the upper right: onto the base, but past the tag.
    const towards = JSON.stringify(await check(robotYaml(world(-45))));
    expect(towards).toContain("on the base");
    expect(towards).not.toContain("inside a model");
  });
});

describe("parseRobot", () => {
  it("fills in what the teacher left out", () => {
    const { mission_minutes: _, ...rest } = testRobot();
    expect(testRobot()).toMatchObject({ robot_access: ["cli"], turn_on_spot: false, night: false });
    expect(parseRobot(JSON.stringify({ ...rest, files: undefined }))).toMatchObject({
      ok: true,
      robot: { mission_minutes: 10, files: {} },
    });
  });

  it.each([
    ["a: [", "its YAML is not valid"],
    ["id: x", "Ask your teacher"],
  ])("explains to a student why %j does not work", (text, message) => {
    expect(parseRobot(text)).toEqual({ ok: false, message: expect.stringContaining(message) });
  });
});

it("takes a tag as a position or with its settings", () => {
  const robot = testRobot({
    world: {
      area: AREA,
      tags: { A: [0, 4], B: { at: [9, 9], hidden: true }, C: { at: [4, 9], text: "Go to 9, 9" } },
    },
    goal: [{ file: "a.json", array_contains: ["$tags.B"] }],
  });
  expect(robotPublic(robot)).toMatchObject({
    world: { tags: { A: [0, 4], B: [9, 9], C: [4, 9] } },
    hiddenTags: ["B"],
    tagTexts: { C: "Go to 9, 9" },
  });
});

it("keeps the model from the browser", () => {
  const robot = testRobot({ llm: { model: "SECRET-MODEL", provider: "SCCH" } });
  expect(JSON.stringify(robotPublic(robot))).not.toMatch(/SECRET-MODEL|SCCH|llm/);
});
