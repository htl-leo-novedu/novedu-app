import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it } from "vitest";
import type { World } from "../world";
import { type DriveResult, RobotPhysics, type Side } from "./robot";

const WORLD: World = {
  area: { from: [-5, -5], to: [35, 35] },
  boxes: [{ from: [-1, 10], to: [1, 12] }],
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

  it("notices a tag only when it is near", async () => {
    const robot = new RobotPhysics(RAPIER, { ...WORLD, tags: { A: [0, 5] } });
    expect(robot.tagInRange).toBeNull();
    await run(robot, robot.driveBy(4, 0, 1));
    expect(robot.tagInRange).toBe("A");
  });
});
