import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it } from "vitest";
import type { World } from "../world";
import { type DriveResult, RobotPhysics, type Side } from "./robot";

const WORLD: World = {
  area: { from: [-5, -5], to: [35, 35] },
  boxes: [{ from: [-1, 10], to: [1, 12] }],
  cylinders: [],
  models: [],
  tags: { A: [5, 0], B: [30, 30] },
};

beforeAll(() => RAPIER.init());

async function run(robot: RobotPhysics, drive: Promise<DriveResult>, maxSeconds = 60) {
  let result: DriveResult | null = null;
  drive.then((r) => {
    result = r;
  });
  for (let i = 0; i < maxSeconds * 60 && !result; i++) {
    robot.step();
    await Promise.resolve();
  }
  for (let i = 0; i < 60; i++) robot.step();
  if (!result) throw new Error("the drive did not end");
  return result as DriveResult;
}

describe("RobotPhysics", () => {
  it("starts at the base, facing up", () => {
    const robot = new RobotPhysics(RAPIER, WORLD);
    expect(robot.position[0]).toBeCloseTo(0, 1);
    expect(robot.position[1]).toBeCloseTo(0, 1);
    expect(Math.cos((robot.heading * Math.PI) / 180)).toBeCloseTo(1, 3);
  });

  it.each([1, 2])("drives straight and back within a few centimetres at %s m/s", async (speed) => {
    const robot = new RobotPhysics(RAPIER, WORLD);
    expect((await run(robot, robot.driveBy(5, 0, speed))).end).toBe("done");
    expect(robot.position[0]).toBeCloseTo(0, 1);
    expect(Math.abs(robot.position[1] - 5)).toBeLessThan(0.08);
    await run(robot, robot.driveBy(-5, 0, speed));
    expect(Math.abs(robot.position[1])).toBeLessThan(0.12);
  });

  it("turns right with positive steering, on a circle of about 1.4 m", async () => {
    const robot = new RobotPhysics(RAPIER, WORLD);
    await run(robot, robot.driveBy((1.4 * Math.PI) / 2, 30, 1));
    expect(robot.heading).toBeGreaterThan(75);
    expect(robot.heading).toBeLessThan(105);
    expect(robot.position[0]).toBeGreaterThan(1);
    expect(robot.position[0]).toBeLessThan(1.9);
  });

  it.each([5, 90, -90, 360])("turns %s degrees on the spot", async (degrees) => {
    const robot = new RobotPhysics(RAPIER, WORLD);
    const { end, distance } = await run(robot, robot.turnBy(degrees));
    expect(end).toBe("done");
    expect(Math.abs(distance - degrees)).toBeLessThan(1);
    const off = ((robot.heading - degrees + 900) % 360) - 180;
    expect(Math.abs(off)).toBeLessThan(1);
    expect(Math.hypot(...robot.position)).toBeLessThan(0.02);
  });

  it("stops a turn at a box, and turns after backing off", async () => {
    const boxes: World["boxes"] = [{ from: [-3, 2], to: [3, 3] }];
    const robot = new RobotPhysics(RAPIER, { ...WORLD, boxes });
    await run(robot, robot.driveBy(1.36, 0, 1));
    const hit = await run(robot, robot.turnBy(90));
    expect(hit).toMatchObject({ end: "bump", side: "front" });
    expect(hit.distance).toBeLessThan(60);
    await run(robot, robot.driveBy(-0.3, 0, 1));
    expect((await run(robot, robot.turnBy(90))).end).toBe("done");
    expect((await run(robot, robot.driveBy(1, 0, 1))).end).toBe("done");
  });

  it("stops at a box, reports the bump once and gets away in reverse", async () => {
    const robot = new RobotPhysics(RAPIER, WORLD);
    const bumps: Side[] = [];
    robot.onBump = (side) => bumps.push(side);
    const hit = await run(robot, robot.driveBy(20, 0, 1));
    expect(hit).toMatchObject({ end: "bump", side: "front" });
    expect(hit.distance).toBeGreaterThan(9);
    expect(bumps).toEqual(["front"]);
    expect((await run(robot, robot.driveBy(2, 0, 1))).end).toBe("blocked");
    expect((await run(robot, robot.driveBy(-3, 0, 1))).end).toBe("done");
    expect(robot.position[1]).toBeLessThan(7);
  });

  it.each([
    ["back", { from: [-2, -4], to: [2, -2] }, -5],
    ["left", { from: [-2, -4], to: [-0.4, 6] }, 0.5],
    ["right", { from: [0.4, -4], to: [2, 6] }, 0.5],
  ] as const)("names the side of a bump: %s", async (side, { from, to }, metres) => {
    const boxes: World["boxes"] = [{ from: [...from], to: [...to] }];
    const robot = new RobotPhysics(RAPIER, { ...WORLD, boxes });
    const steer = side === "back" ? 0 : side === "left" ? -30 : 30;
    expect(await run(robot, robot.driveBy(metres, steer, 1))).toMatchObject({ end: "bump", side });
  });

  it("is done at once with a drive or turn of 0", async () => {
    const robot = new RobotPhysics(RAPIER, WORLD);
    expect(await robot.driveBy(0, 20, 1)).toEqual({ end: "done", distance: 0 });
    expect(await robot.turnBy(0)).toEqual({ end: "done", distance: 0 });
    expect(robot.driving).toBe(false);
  });

  it("tells where on the map its distance sensor hit something, at any angle", () => {
    const boxes: World["boxes"] = [
      { from: [2, -1], to: [3, 1] },
      { from: [-1, 7], to: [1, 8] },
    ];
    const robot = new RobotPhysics(RAPIER, { ...WORLD, boxes });
    const right = robot.measure(90);
    expect(right).toMatchObject({ hit: true });
    expect(right.distance).toBeCloseTo(2, 1);
    expect(right.to[0]).toBeCloseTo(2, 1);
    expect(right.to[1]).toBeCloseTo(0, 1);
    expect(robot.measure(-90).distance).toBeCloseTo(5, 1);
    // The box ahead is too far away.
    expect(robot.measure()).toMatchObject({ hit: false, distance: 5 });
  });

  it("bumps into cylinders and models, and measures their real shape", async () => {
    const robot = new RobotPhysics(RAPIER, {
      ...WORLD,
      cylinders: [{ at: [3, 0], radius: 1 }],
      models: [
        { at: [0, 5], radius: 1 },
        // Turned by 90 degrees, it is 1 metre wide and 4 metres deep.
        { at: [-3, 0], size: [4, 1], rotation: 90 },
      ],
    });
    expect(robot.measure(90).distance).toBeCloseTo(2, 1);
    expect(robot.measure(-90).distance).toBeCloseTo(2.5, 1);
    expect(robot.measure(0).distance).toBeCloseTo(4, 1);
    // Past the round one, where a square one would still be.
    expect(robot.measure(16)).toMatchObject({ hit: false });
    expect(await run(robot, robot.driveBy(9, 0, 1))).toMatchObject({ end: "bump", side: "front" });
  });

  it("turns a model clockwise, like a compass", () => {
    const models: World["models"] = [{ at: [0, 3], size: [6, 0.2], rotation: 45 }];
    const robot = new RobotPhysics(RAPIER, { ...WORLD, boxes: [], models });
    // Its right end comes towards the robot, its left end goes away.
    expect(robot.measure(30).distance).toBeLessThan(2.5);
    expect(robot.measure(-30).distance).toBeGreaterThan(4);
  });

  it("notices a tag only when it is near", async () => {
    const robot = new RobotPhysics(RAPIER, { ...WORLD, tags: { A: [0, 5] } });
    expect(robot.tagInRange).toBeNull();
    await run(robot, robot.driveBy(4, 0, 1));
    expect(robot.tagInRange).toBe("A");
  });
});
