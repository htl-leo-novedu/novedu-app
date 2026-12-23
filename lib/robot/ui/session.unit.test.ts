import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { parse } from "yaml";
import { RobotYamlSchema, robotPublic } from "../activity/schema";
import type { RobotStepResult } from "../server/actions";
import type { RobotStepInput } from "../server/messages";
import { RobotSession } from "./session";

// The agent's loop with a scripted model on a fast clock.

const activity = robotPublic(
  RobotYamlSchema.parse(
    parse(readFileSync("lib/robot/example/collect-the-codes.yaml", "utf8")),
  ) as Parameters<typeof robotPublic>[0],
);

it("stops a command that never ends, so the agent hears of the bump", async () => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  const steps: RobotStepInput[] = [];
  let secondsAtLastStep = 0;
  const step = (input: RobotStepInput): Promise<RobotStepResult> => {
    steps.push(structuredClone(input));
    secondsAtLastStep = session.mission?.seconds ?? 0;
    const command = "drive -10; while true; do sleep 1; gps; done";
    // The second step is never answered: it shows what the agent gets to see.
    return steps.length === 1
      ? Promise.resolve({ ok: true, text: "", calls: [{ id: "1", command }] })
      : new Promise(() => {});
  };
  const session = await RobotSession.open({ activity, code: "x", storageKey: "x", step });
  const world = session as unknown as { stepWorld: () => void };
  // Five simulated seconds at a time, instead of the clock that `run` starts.
  const timer = setInterval(() => {
    for (let i = 0; i < 300; i++) world.stepWorld();
  }, 0);
  void session.startMission("Go!");
  await vi.waitFor(() => expect(steps.length).toBe(2), { timeout: 4000 });
  expect(secondsAtLastStep).toBeGreaterThan(119);
  expect(secondsAtLastStep).toBeLessThan(150);
  session.cancelMission();
  clearInterval(timer);

  const output = steps[1]?.messages.at(-1);
  expect(output).toMatchObject({ role: "output", id: "1" });
  expect(output?.text).toContain("stopped after 2 minutes");
  expect(output?.text).toContain("Bump at the back");
});
