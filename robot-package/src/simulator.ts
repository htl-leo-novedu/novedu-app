// A robot in a world of its own, for tests on the student's computer. The same physics and
// commands as on the robot in Novedu. Node only.

import RAPIER from "@dimforge/rapier3d-compat";
import type { Robot } from "./api";
import { createRobot } from "./client";
import { type CommandHost, robotCommand } from "./core/commands";
import { RobotPhysics, STEP_SECONDS } from "./core/robot";
import type { Point, World } from "./world";

export type { Box, Cylinder, Model, Point } from "./world";

/** The site. x points right, y points up, the robot starts at 0,0 and looks up. */
export interface SimulatedWorld extends Partial<World> {
  /** Whether the robot can `turn`, like `turn_on_spot` in the activity. Default false. */
  turnOnSpot?: boolean;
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
  let seconds = 0;
  let bumps = 0;
  let waiting = 0;
  let pumping = false;
  let sleepers: { until: number; wake: () => void }[] = [];
  physics.onBump = () => {
    bumps++;
  };

  function step() {
    physics.step();
    seconds += STEP_SECONDS;
    const [x, y] = physics.position;
    const [lastX, lastY] = path.at(-1) ?? [0, 0];
    if (Math.hypot(x - lastX, y - lastY) > 0.2) path.push([x, y]);
    const due = sleepers.filter((sleeper) => sleeper.until <= seconds);
    if (due.length === 0) return;
    sleepers = sleepers.filter((sleeper) => sleeper.until > seconds);
    for (const sleeper of due) sleeper.wake();
  }

  async function pump() {
    if (pumping) return;
    pumping = true;
    while (waiting > 0) {
      step();
      // The script gets its turn between two steps, as on the robot.
      await new Promise((next) => setImmediate(next));
    }
    pumping = false;
  }

  const sleep = (time: number) =>
    new Promise<void>((wake) => {
      sleepers.push({ until: seconds + time, wake });
    });
  const host: CommandHost = {
    robot: physics,
    turnOnSpot,
    driveRefusal: () => null,
    measureDistance: (angle) => physics.measure(angle),
    takePhoto: async () => null,
    readTag: (name) => `TEST-${name}`,
    mission: () => null,
    tick: () => sleep(0),
  };

  const robot = createRobot(async (name, args) => {
    if (name === "stop") {
      physics.stop();
      return {};
    }
    waiting++;
    void pump();
    try {
      if (name === "sleep") {
        await sleep(Number(args[0]));
        return {};
      }
      const { stdout } = await robotCommand([name, ...args, "--output-format=json"], host);
      return JSON.parse(stdout) as object;
    } finally {
      waiting--;
    }
  });
  const extras = {
    get seconds() {
      return seconds;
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
