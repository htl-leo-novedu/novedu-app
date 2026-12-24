import type { Robot } from "./api";

export type { DistanceOptions, DistanceResult, DriveOptions, DriveResult, Robot } from "./api";

/** Connects to the robot this script runs on. */
export async function connect(): Promise<Robot> {
  // The robot brings its own version of this module; this one is what a computer runs.
  throw new Error(
    'connect() works only on the robot. On your computer use simulate() from "@novedu/robot/simulator".',
  );
}
