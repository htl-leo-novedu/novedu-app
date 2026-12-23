// The robot's own shell commands in words: `help` in the terminal and the agent's system
// prompt show the same text, so a student can look up everything the agent knows.

import {
  CAMERA_DEGREES,
  DEFAULT_SPEED,
  DISTANCE_RANGE,
  MAX_SPEED,
  MAX_STEER_DEGREES,
  TAG_RANGE,
} from "./robot";

/** Older pictures leave the conversation, each one costs as much as a page of text. */
export const MAX_PICTURES = 6;

export const ROBOT_COMMANDS_HELP = `drive <metres> [--steer <degrees>] [--speed <m/s>]
    Drives along a path of this length and waits until it is done.
    Negative metres drive in reverse. --steer turns the front wheels,
    ${-MAX_STEER_DEGREES} (left) to ${MAX_STEER_DEGREES} (right), default 0. --speed is up to ${MAX_SPEED}, default ${DEFAULT_SPEED}.
    Stops with exit code 1 when the robot bumps into something.
gps
    Prints the position of the robot's centre as x,y in metres.
    The base is 0,0.
    x grows to the right on the map, y grows upwards.
compass
    Prints the heading in degrees: 0 is up on the map, 90 right,
    180 down, 270 left.
distance [--angle <degrees>]
    Prints the free metres between the gps position and the next
    obstacle or wall. ${DISTANCE_RANGE.toFixed(2)} means that there is nothing within ${DISTANCE_RANGE} m.
    --angle turns the sensor relative to the heading, -180 to 180,
    negative is left, default 0. The robot itself does not move.
photo [--angle <degrees>]
    Takes a picture, ${CAMERA_DEGREES} degrees wide. --angle works like for distance.
    The agent gets the picture when its command ends, and sees only
    its latest ${MAX_PICTURES} pictures.
nfc read
    Prints the code of an NFC tag within ${TAG_RANGE} m of the robot.
    Exit code 1 if there is none.
status
    Prints whether the robot is on a mission and the time left.`;

/** Simulated seconds after which one command of the agent is stopped, so it can react. */
export const MAX_COMMAND_SECONDS = 120;
export const COMMAND_LIMIT =
  `A command of the agent is stopped after ${MAX_COMMAND_SECONDS / 60} minutes. Its output is lost then, its files stay. ` +
  "Sensor messages reach the agent when its command ends.";

export const CAR_FACTS =
  "The robot is a car with four wheels and front steering. It cannot turn on the spot. " +
  `With ${MAX_STEER_DEGREES} degrees of steering it drives a circle with a radius of about 1.4 m, ` +
  "so a quarter turn takes about 2.2 m. It is 1.2 m long and 0.7 m wide.";
