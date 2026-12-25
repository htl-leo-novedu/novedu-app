// A robot in a world of its own, for tests on the student's computer. The same physics and
// commands as on the robot in Novedu. Node only.

import RAPIER from "@dimforge/rapier3d-compat";
import type { Robot } from "./api";
import { createRobot } from "./client";
import { type CommandHost, scriptCall } from "./core/commands";
import { RobotPhysics, STEP_SECONDS } from "./core/robot";
import { WorldClock } from "./core/world-clock";
import type { Point, World } from "./world";

export type { Box, Cylinder, Model, Point } from "./world";

/** The site. x points right, y points up, the robot starts at 0,0 and looks up. */
export interface SimulatedWorld extends Partial<World> {
  /** Whether the robot can `turn`, like `turn_on_spot` in the activity. Default false. */
  turnOnSpot?: boolean;
  /** Whether the robot has a `light`, like with `night` in the activity. Default false. */
  night?: boolean;
}

export interface SimulatedRobot extends Robot {
  /** Simulated seconds since the start. */
  readonly seconds: number;
  /** How often the robot bumped into something. */
  readonly bumps: number;
  /** Where the robot was, a point for about every 0.2 metres. */
  readonly path: readonly Point[];
}

/** Loaded once: loading it again while a robot starts would mix up their worlds. */
let engine: Promise<void> | undefined;

/**
 * Starts a simulated robot. Without `area`, walls stand 40 metres away on every side.
 * The code of a tag is `TEST-` and its name. Time passes only while a script waits for the
 * robot, and then as fast as the computer can.
 */
export async function simulate({
  turnOnSpot = false,
  night = false,
  ...world
}: SimulatedWorld = {}): Promise<SimulatedRobot> {
  engine ??= RAPIER.init();
  await engine;
  const physics = new RobotPhysics(RAPIER, {
    area: { from: [-40, -40], to: [40, 40] },
    boxes: [],
    cylinders: [],
    models: [],
    tags: {},
    ...world,
  });
  const path: Point[] = [physics.position];
  let bumps = 0;
  let waiting = 0;
  let pumping = false;
  physics.onBump = () => {
    bumps++;
  };

  const clock = new WorldClock(() => {
    physics.step();
    const [x, y] = physics.position;
    const [lastX, lastY] = path.at(-1) ?? [0, 0];
    if (Math.hypot(x - lastX, y - lastY) > 0.2) path.push([x, y]);
  });

  async function pump() {
    if (pumping) return;
    pumping = true;
    while (waiting > 0) {
      clock.advance(STEP_SECONDS);
      // The script gets its turn between two steps, as on the robot.
      await new Promise((next) => setImmediate(next));
    }
    pumping = false;
  }

  const host: CommandHost = {
    robot: physics,
    turnOnSpot,
    night,
    driveRefusal: () => null,
    measureDistance: (angle) => physics.measure(angle),
    takePhoto: async () => null,
    readTag: (name) => `TEST-${name}`,
    mission: () => null,
    sleep: (seconds) => clock.sleep(seconds),
  };

  const robot = createRobot(async (name, args) => {
    waiting++;
    try {
      const answer = scriptCall([name, ...args], host);
      void pump();
      return await answer;
    } finally {
      waiting--;
    }
  });
  const extras = {
    get seconds() {
      return clock.now;
    },
    get bumps() {
      return bumps;
    },
    get path() {
      return path;
    },
  };
  return new Proxy(robot, {
    get: (target, name) => Reflect.get(name in extras ? extras : target, name),
  }) as SimulatedRobot;
}
