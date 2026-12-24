import { expect, it, vi } from "vitest";
import { STEP_SECONDS } from "@/robot-package/src/core/robot";
import { WorldClock } from "./world-clock";

it("goes on in whole steps and keeps the rest for later", () => {
  const step = vi.fn();
  const clock = new WorldClock(step);
  clock.advance(STEP_SECONDS * 0.6);
  expect(step).not.toHaveBeenCalled();
  clock.advance(STEP_SECONDS * 0.6);
  expect(step).toHaveBeenCalledOnce();
  expect(clock.now).toBeCloseTo(STEP_SECONDS);
});

it("catches up at most two minutes, as after a hidden tab", () => {
  const clock = new WorldClock(() => {});
  clock.advance(3600);
  expect(clock.now).toBeCloseTo(120, 0);
});

it("wakes sleepers when their time has come, or all at once", async () => {
  const clock = new WorldClock(() => {});
  const woken: string[] = [];
  const sleep = (name: string, seconds: number) =>
    clock.sleep(seconds).then(() => woken.push(name));
  const all = [sleep("long", 60), sleep("short", 1), sleep("next step", 0)];
  clock.advance(STEP_SECONDS);
  await all[2];
  expect(woken).toEqual(["next step"]);
  clock.advance(1);
  await all[1];
  expect(woken).toEqual(["next step", "short"]);
  clock.wakeAll();
  await all[0];
  expect(clock.now).toBeLessThan(2);
});
