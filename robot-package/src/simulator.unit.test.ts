import { expect, it } from "vitest";
import { connect } from "./index";
import { simulate } from "./simulator";

const WALL = { boxes: [{ from: [-2, 6], to: [2, 8] }] } satisfies Parameters<typeof simulate>[0];

it("drives, measures and reads tags", async () => {
  const robot = await simulate({ ...WALL, tags: { A: [0, 4] } });
  expect(await robot.nfc.read()).toBeNull();
  expect(await robot.distance()).toEqual({ distance: 5, hit: false });
  expect(await robot.drive(3)).toEqual({ result: "done", driven: expect.closeTo(3, 1) });
  expect((await robot.gps()).y).toBeCloseTo(3, 0);
  expect(await robot.compass()).toBe(0);
  expect(await robot.nfc.read()).toBe("TEST-A");
  expect(await robot.distance()).toEqual({ distance: expect.closeTo(3, 0), hit: true });
  expect(await robot.distance({ angle: 270 })).toEqual(await robot.distance({ angle: -90 }));
  expect(robot.path.length).toBeGreaterThan(10);
  expect(robot.bumps).toBe(0);
});

it("ends a drive at an obstacle", async () => {
  const robot = await simulate(WALL);
  expect(await robot.drive(20)).toMatchObject({ result: "bump", side: "front" });
  expect(robot.bumps).toBe(1);
});

it("lets a script measure while it drives, and stop", async () => {
  const robot = await simulate(WALL);
  const driving = robot.drive(20);
  while ((await robot.distance()).distance > 1.5) await robot.sleep(0.1);
  await robot.stop();
  expect((await driving).result).toBe("stopped");
  expect(robot.bumps).toBe(0);
});

it("counts only the time in which a script waits for the robot", async () => {
  const robot = await simulate();
  await robot.sleep(60);
  expect(robot.seconds).toBeCloseTo(60, 0);
  const before = robot.seconds;
  await new Promise((next) => setTimeout(next, 30));
  expect(robot.seconds).toBe(before);
});

it("repeats a run exactly", async () => {
  const run = async () => {
    const robot = await simulate();
    await robot.drive(4, { steer: 15, speed: 2 });
    return { ...(await robot.gps()), seconds: robot.seconds };
  };
  expect(await run()).toEqual(await run());
});

it("runs several robots at once, each in its own world", async () => {
  const drive = async (metres: number) => {
    const robot = await simulate();
    await robot.drive(metres);
    return (await robot.gps()).y;
  };
  const ends = await Promise.all([drive(3), drive(2), drive(1)]);
  expect(ends.map(Math.round)).toEqual([3, 2, 1]);
});

it("turns on the spot only when it is allowed to", async () => {
  const robot = await simulate({ turnOnSpot: true });
  expect(await robot.turn(90)).toEqual({ result: "done", turned: 90 });
  expect(await robot.compass()).toBe(90);
  await expect((await simulate()).turn(90)).rejects.toThrow("cannot turn on the spot");
});

it("has a light only at night", async () => {
  const robot = await simulate({ night: true });
  await robot.light(-45);
  await robot.light("off");
  await expect(robot.light(400)).rejects.toThrow("between -360 and 360");
  await expect((await simulate()).light(0)).rejects.toThrow("this robot has no light");
});

it("explains a wrong use", async () => {
  const robot = await simulate();
  await expect(robot.drive(1, { steer: 90 })).rejects.toThrow("--steer must be between");
  await expect(robot.drive(Number.NaN)).rejects.toThrow("not a number");
  await expect(robot.sleep(Number.NaN)).rejects.toThrow("not a number");
  expect(() => (robot as unknown as { fly: () => void }).fly()).toThrow(
    "There is: drive, turn, stop",
  );
  await expect(connect()).rejects.toThrow("only on the robot");
});
