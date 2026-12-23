// Loads the robot YAML behind a verified code. SERVER-ONLY: reads the database.

import { loadAppHostedYaml } from "@/lib/app-hosted-yaml";
import { parseRobot, ROBOT_NOUN, type RobotParseResult } from "../activity/load";

export function loadRobot(url: string): Promise<RobotParseResult> {
  return loadAppHostedYaml(url, ROBOT_NOUN, parseRobot, async (parsed) => parsed);
}
