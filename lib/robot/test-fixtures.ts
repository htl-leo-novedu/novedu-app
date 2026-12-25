// The synthetic activity of the robot's tests (docs/testing.md, "Test fixtures"): a tag
// straight ahead of the base, an obstacle behind it. Only tests import this file.

import { stringify } from "yaml";
import { type RobotYaml, RobotYamlSchema, robotPublic } from "./activity/schema";

const DOC = {
  id: "test-robot",
  title: "Test robot",
  mission: "MISSION-MARKER",
  llm: { model: "test-model" },
  mission_minutes: 5,
  world: {
    area: { from: [-5, -5], to: [15, 15] },
    boxes: [{ from: [-2, 9], to: [2, 11] }],
    tags: { A: [0, 4], B: [10, 0] },
  },
  files: { "AGENTS.md": "AGENTS-MARKER\n", "scripts/go.sh": "echo go\n" },
  goal: [{ file: "codes.json", array_contains: ["$tags.A"] }],
};

/** The activity as a teacher writes it, with some fields replaced. */
export const robotYaml = (fields: object = {}) => stringify({ ...DOC, ...fields });

export const testRobot = (fields: object = {}): RobotYaml =>
  RobotYamlSchema.parse({ ...DOC, ...fields });

/** The same as the browser gets it. */
export const testActivity = (fields: object = {}) => robotPublic(testRobot(fields));
