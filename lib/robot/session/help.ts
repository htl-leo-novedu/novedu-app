// The text of `help` in the student's terminal.

import { wrapped } from "@/robot-package/src/core/commands";
import { MISSION_FILE, ROBOT_ACCESS, type RobotAccess, type RobotPublic } from "../activity/schema";
import { COMMAND_LIMIT, NODE_LIMIT, ROBOT_DTS_PATH, robotFacts } from "../core/command-docs";

const AGENT_ACCESS: Record<RobotAccess, string> = {
  tools: 'The agent can call tools. "tools" shows them as the model sees them.',
  cli: 'The agent can use the same command "robot".',
  node: `The agent can run JavaScript: node script.js. You can do the same. The library @novedu/robot is described in ${ROBOT_DTS_PATH}`,
};
const agentAccess = (access: RobotAccess[]) =>
  ROBOT_ACCESS.filter((way) => access.includes(way))
    .map((way) => wrapped(AGENT_ACCESS[way]))
    .join("\n");

export const terminalHelp = ({
  access,
  turnOnSpot,
}: RobotPublic) => `The goal of your mission:   cat ${MISSION_FILE}
Files and folders:          ls, cat, mkdir, cp, mv, rm
Create or edit a file:      vim AGENTS.md
Run a script:               bash scripts/goto.sh
Save a file on your PC:     download <file>
First version of the files: restore

Drive and read the sensors:  robot --help
${agentAccess(access)}

${wrapped(robotFacts(turnOnSpot))}

${wrapped(access.includes("node") ? `${COMMAND_LIMIT} ${NODE_LIMIT.replaceAll("`", "")}` : COMMAND_LIMIT)}

The map does not show obstacles. It keeps a dot for each place where
the distance sensor hit something, whoever took the reading.
Pictures appear in the chat. The agent sees only its own.

Here you can drive for a test. Tags then answer with a test code.
"robot home" puts the robot back to the base after a test drive.

Ctrl+C stops a running command.
`;
