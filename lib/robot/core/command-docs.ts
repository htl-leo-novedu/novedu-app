// Facts about the robot in words, the same for the agent's system prompt and for `help`
// in the terminal. The command `robot` explains itself (commands.ts).

import type { RobotKind } from "@/robot-package/src/core/commands";
import { CORNER_RADIUS, MAX_STEER_DEGREES } from "@/robot-package/src/core/robot";

/** Simulated seconds after which one command of the agent is stopped, so it can react. */
export const MAX_COMMAND_SECONDS = 120;
export const COMMAND_LIMIT =
  `A command of the agent is stopped after ${MAX_COMMAND_SECONDS / 60} minutes. Its output is lost then, its files stay. ` +
  "Sensor messages reach the agent when its command ends.";
export const NODE_LIMIT = "A script of `node` keeps what it printed until then.";
/** The API of the library, a file on the robot's disk. */
export const ROBOT_DTS_PATH = "/usr/share/robot/robot.d.ts";

export const robotFacts = ({ turnOnSpot, night }: RobotKind) =>
  "The robot is a car with four wheels and front steering. " +
  `It ${turnOnSpot ? "can also" : "cannot"} turn on the spot. ` +
  `With ${MAX_STEER_DEGREES} degrees of steering it drives a circle with a radius of about 1.4 m, ` +
  "so a quarter turn takes about 2.2 m. It is 1.2 m long and 0.7 m wide" +
  (turnOnSpot ? `, its corners are ${CORNER_RADIUS.toFixed(1)} m from its centre.` : ".") +
  (night ? " It is night on the site." : "");
