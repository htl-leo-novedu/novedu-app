/**
 * The robot's API for JavaScript. An example, run it with `node look.js 90`:
 *
 *   import { connect } from "@novedu/robot";
 *   const robot = await connect();
 *   const { distance, hit } = await robot.distance({ angle: Number(process.argv[2]) });
 *   console.log(hit ? `something is ${distance} m away` : "free");
 */
export interface Robot {
  /**
   * Drives along a path of this length and waits until it is done. Negative metres drive
   * in reverse. A bump ends the drive; it is a result, not an error.
   * To measure while the robot drives, do not await the drive at once.
   */
  drive(metres: number, options?: DriveOptions): Promise<DriveResult>;
  /**
   * Turns on the spot and waits until it is done: positive degrees to the right, negative
   * to the left, up to 360. A bump ends the turn. Only some activities have a robot that can
   * do this. With any other robot it is an error.
   */
  turn(degrees: number): Promise<TurnResult>;
  /** Ends a running drive or turn. Its result is then "stopped". */
  stop(): Promise<void>;
  /**
   * The position of the robot's centre in metres. The base is 0,0. x grows to the right on
   * the map, y grows upwards.
   */
  gps(): Promise<{ x: number; y: number }>;
  /** The heading in degrees: 0 is up on the map, 90 right, 180 down, 270 left. */
  compass(): Promise<number>;
  /** The free metres between the gps position and the next obstacle or wall. */
  distance(options?: DistanceOptions): Promise<DistanceResult>;
  /**
   * Switches the light on and points it: degrees relative to the heading, 0 is ahead, 90
   * right, -90 left. It stays on and moves with the robot until "off". Only the robot of an
   * activity at night has a light. With any other robot it is an error.
   */
  light(direction: number | "off"): Promise<void>;
  nfc: {
    /** The code or text of an NFC tag within 1.5 m of the robot, or null. */
    read(): Promise<string | null>;
  };
  /** The mission's number and the time left. Both are null without a mission. */
  status(): Promise<{ mission: number | null; secondsLeft: number | null }>;
  /** Waits in the robot's own time. */
  sleep(seconds: number): Promise<void>;
}

export interface DriveOptions {
  /** Turns the front wheels, -30 (left) to 30 (right) degrees. Default 0. */
  steer?: number;
  /** Metres per second, 0.1 to 2. Default 1. */
  speed?: number;
}

export interface DriveResult {
  /** "blocked": something is in the way, the robot cannot move. */
  result: "done" | "bump" | "blocked" | "stopped";
  /** Metres driven, negative in reverse. */
  driven: number;
  /** The side of a bump. */
  side?: "front" | "back" | "left" | "right";
}

export interface TurnResult {
  /** "blocked": something is in the way, the robot cannot turn. */
  result: "done" | "bump" | "blocked" | "stopped";
  /** Degrees turned, negative to the left. */
  turned: number;
  /** The side of a bump. */
  side?: "front" | "back" | "left" | "right";
}

export interface DistanceOptions {
  /** Degrees relative to the heading: 90 is right, 180 behind, -90 or 270 left. Default 0. */
  angle?: number;
}

export interface DistanceResult {
  distance: number;
  /** false: there is nothing within 5 m, and distance is 5. */
  hit: boolean;
}
