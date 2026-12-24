// Facts about the robot in words, the same for the agent's system prompt and for `help`
// in the terminal. The command `robot` explains itself (commands.ts).

import { MAX_STEER_DEGREES } from "./robot";

/** Older pictures leave the conversation, each one costs as much as a page of text. */
export const MAX_PICTURES = 6;

/** Simulated seconds after which one command of the agent is stopped, so it can react. */
export const MAX_COMMAND_SECONDS = 120;
export const COMMAND_LIMIT =
  `A command of the agent is stopped after ${MAX_COMMAND_SECONDS / 60} minutes. Its output is lost then, its files stay. ` +
  "Sensor messages reach the agent when its command ends.";

export const CAR_FACTS =
  "The robot is a car with four wheels and front steering. It cannot turn on the spot. " +
  `With ${MAX_STEER_DEGREES} degrees of steering it drives a circle with a radius of about 1.4 m, ` +
  "so a quarter turn takes about 2.2 m. It is 1.2 m long and 0.7 m wide.";
