// Loads the robot YAML behind a verified code and finds its 3D models. SERVER-ONLY: reads
// the database.

import { loadAppHostedYaml } from "@/lib/app-hosted-yaml";
import { resolveModelRef } from "@/lib/image-resolve";
import { parseRobot, ROBOT_NOUN, type RobotParseResult } from "../activity/load";
import type { RobotYaml } from "../activity/schema";

export function loadRobot(url: string): Promise<RobotParseResult> {
  return loadAppHostedYaml(url, ROBOT_NOUN, parseRobot, async (parsed) => parsed);
}

/** Where the browser loads each model of the world; null for an unknown hosted name. */
export function modelUrls({ world }: RobotYaml, fileUrl: string): Promise<(string | null)[]> {
  return Promise.all(
    world.models.map(async (model) => (await resolveModelRef(model, fileUrl))?.url ?? null),
  );
}
