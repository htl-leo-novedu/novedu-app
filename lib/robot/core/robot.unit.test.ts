import RAPIER from "@dimforge/rapier3d-compat";
import { beforeAll, describe, expect, it } from "vitest";
import type { World } from "../activity/schema";
import { type DriveResult, Robot, type Side } from "./robot";

const WORLD: World = {
  area: { from: [-5, -5], to: [35, 35] },
  boxes: [{ from: [-1, 10], to: [1, 12] }],
  tags: { A: [5, 0], B: [30, 30] },
};

beforeAll(() => RAPIER.init());

async function run(robot: Robot, drive: Promise<DriveResult>, maxSeconds = 60) {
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

describe("Robot", () => {
  it("starts at the base, facing up", () => {
    const robot = new Robot(RAPIER, WORLD);
    expect(robot.position[0]).toBeCloseTo(0, 1);
    expect(robot.position[1]).toBeCloseTo(0, 1);
    expect(Math.cos((robot.heading * Math.PI) / 180)).toBeCloseTo(1, 3);
    expect(robot.distanceAhead).toBeCloseTo(10 - 0.6, 1);
  });

  it.each([1, 2])("drives straight and back within a few centimetres at %s m/s", async (speed) => {
    const robot = new Robot(RAPIER, WORLD);
    expect((await run(robot, robot.driveBy(5, 0, speed))).end).toBe("done");
    expect(robot.position[0]).toBeCloseTo(0, 1);
    expect(Math.abs(robot.position[1] - 5)).toBeLessThan(0.08);
    await run(robot, robot.driveBy(-5, 0, speed));
    expect(Math.abs(robot.position[1])).toBeLessThan(0.12);
  });

  it("turns right with positive steering, on a circle of about 1.4 m", async () => {
    const robot = new Robot(RAPIER, WORLD);
    await run(robot, robot.driveBy((1.4 * Math.PI) / 2, 30, 1));
    expect(robot.heading).toBeGreaterThan(75);
    expect(robot.heading).toBeLessThan(105);
    expect(robot.position[0]).toBeGreaterThan(1);
    expect(robot.position[0]).toBeLessThan(1.9);
  });

  it("stops at a box, reports the bump once and gets away in reverse", async () => {
    const robot = new Robot(RAPIER, WORLD);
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

  it("tells where on the map its distance sensor hit the box", () => {
    const beam = new Robot(RAPIER, WORLD).lookAhead();
    expect(beam.hit).toBe(true);
    expect(beam.to[0]).toBeCloseTo(0, 1);
    expect(beam.to[1]).toBeCloseTo(10, 1);
  });

  it("notices a tag only when it is near", async () => {
    const robot = new Robot(RAPIER, { ...WORLD, tags: { A: [0, 5] } });
    expect(robot.tagInRange).toBeNull();
    await run(robot, robot.driveBy(4, 0, 1));
    expect(robot.tagInRange).toBe("A");
  });
});
