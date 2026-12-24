import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { type RobotAccess, RobotYamlSchema, robotPublic } from "../activity/schema";
import type { RobotStepResult } from "../server/actions";
import { RobotStepInput } from "../server/messages";
import { RobotSession } from "./session";

// The agent's loop with a scripted model on a fast clock.

const activity = robotPublic(
  RobotYamlSchema.parse(
    parse(readFileSync("lib/robot/example/collect-the-codes.yaml", "utf8")),
  ) as Parameters<typeof robotPublic>[0],
);

/** Five simulated seconds at a time, instead of the clock that `run` starts. */
function fastClock(session: RobotSession) {
  const world = session as unknown as { stepWorld: () => void };
  const timer = setInterval(() => {
    for (let i = 0; i < 300; i++) world.stepWorld();
  }, 0);
  return () => clearInterval(timer);
}

beforeEach(() => {
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
});

it("shows the agent its latest pictures after the outputs of the step", async () => {
  const steps: RobotStepInput[] = [];
  const step = (input: RobotStepInput): Promise<RobotStepResult> => {
    steps.push(structuredClone(input));
    const calls = [
      { id: "1", command: "for a in 0 10 20 30 40 50; do robot photo --angle $a; done" },
      { id: "2", command: "robot photo --angle -90; robot photo --angle x" },
    ];
    return Promise.resolve({ ok: true, text: "", calls: steps.length === 1 ? calls : [] });
  };
  const session = await RobotSession.open({ activity, code: "x", storageKey: "x", step });
  const shoot = (_at: unknown, heading: number) =>
    `data:image/jpeg;base64,${btoa(String((Math.round(heading) + 360) % 360))}`;
  Object.assign(session, { camera: Promise.resolve({ shoot }) });
  const stop = fastClock(session);
  await session.runInTerminal("robot photo");
  await session.send("What do you see?");
  stop();

  const messages = RobotStepInput.parse(steps[1]).messages;
  expect(messages.map((m) => m.role)).toEqual([
    "user",
    "agent",
    "output",
    "output",
    ...Array(7).fill("photo"),
  ]);
  expect(messages[3]).toMatchObject({ text: expect.stringContaining('"x" is not a number') });
  // photo-1 is the student's own; photo-2 is the agent's oldest one, which it no longer sees.
  expect(messages[4]).toEqual({ role: "photo", name: "photo-2", at: [0, 0], direction: 0 });
  expect(messages[10]).toMatchObject({ name: "photo-8", direction: 270, image: shoot(0, 270) });
  expect(session.items.filter((item) => item.kind === "photo")).toHaveLength(8);
});

it("stops a command that never ends, so the agent hears of the bump", async () => {
  const steps: RobotStepInput[] = [];
  let secondsAtLastStep = 0;
  const step = (input: RobotStepInput): Promise<RobotStepResult> => {
    steps.push(structuredClone(input));
    secondsAtLastStep = session.mission?.seconds ?? 0;
    const command = "robot drive -10; while true; do sleep 1; robot gps; done";
    // The second step is never answered: it shows what the agent gets to see.
    return steps.length === 1
      ? Promise.resolve({ ok: true, text: "", calls: [{ id: "1", command }] })
      : new Promise(() => {});
  };
  const session = await RobotSession.open({ activity, code: "x", storageKey: "x", step });
  const stop = fastClock(session);
  void session.startMission("Go!");
  await vi.waitFor(() => expect(steps.length).toBe(2), { timeout: 4000 });
  expect(secondsAtLastStep).toBeGreaterThan(119);
  expect(secondsAtLastStep).toBeLessThan(150);
  session.cancelMission();
  stop();

  const output = steps[1]?.messages.at(-1);
  expect(output).toMatchObject({
    role: "output",
    id: "1",
    text: expect.stringMatching(/stopped after 2 minutes[\s\S]*Bump at the back/),
  });
});

it("starts a mission without the earlier conversation", async () => {
  const steps: RobotStepInput[] = [];
  const step = (input: RobotStepInput): Promise<RobotStepResult> => {
    steps.push(structuredClone(input));
    return steps.length === 1
      ? Promise.resolve({ ok: true, text: "Hello!", calls: [] })
      : new Promise(() => {});
  };
  const session = await RobotSession.open({ activity, code: "x", storageKey: "x", step });
  await session.send("The secret word is Tulip.");
  void session.startMission("Go!");
  await vi.waitFor(() => expect(steps.length).toBe(2));
  expect(steps[1]?.messages).toEqual([
    { role: "user", text: expect.stringMatching(/^\[Mission 1 starts\.[\s\S]*Go!$/) },
  ]);
  expect(session.items.map((item) => item.kind)).toEqual(["student", "agent", "fresh", "mission"]);
  session.cancelMission();
});

it("runs time faster, but not while the agent thinks", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  try {
    const step = () => new Promise<RobotStepResult>(() => {});
    const session = await RobotSession.open({ activity, code: "x", storageKey: "x", step });
    const world = session as unknown as { stepWorld: () => void };
    let steps = 0;
    world.stepWorld = () => {
      steps++;
    };
    const stop = session.run();
    const second = () => {
      steps = 0;
      now += 1000;
      vi.advanceTimersByTime(8);
      return steps / 60;
    };
    expect(second()).toBeCloseTo(1, 1);
    session.setSpeed(4);
    expect(second()).toBeCloseTo(4, 1);
    session.thinking = true;
    expect(second()).toBeCloseTo(1, 1);
    stop();
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
});

it("resets the files to their first state, but not while the agent works", async () => {
  const step = () => new Promise<RobotStepResult>(() => {});
  const session = await RobotSession.open({ activity, code: "x", storageKey: "x", step });
  const first = await session.disk.files();
  await session.runInTerminal(
    "echo x > AGENTS.md; rm -r scripts; mkdir -p a/b; echo y > a/b/c.txt; echo z > .hidden",
  );
  expect(await session.newFiles()).toEqual([".hidden", "a/b/c.txt"]);
  expect(await session.resetFiles()).toBeNull();
  expect(await session.disk.files()).toEqual(first);
  expect((await session.runInTerminal("ls -A; cat MISSION.md")).stdout).toMatch(
    /^AGENTS.md\nMISSION.md\nscripts\n# Collect the codes/,
  );

  await session.runInTerminal("echo x > new.txt");
  void session.send("Hi");
  expect(await session.resetFiles()).toContain("Wait");
  expect(await session.newFiles()).toEqual(["new.txt"]);
  session.stopAgent();
});

it("reaches the robot only in the ways that the teacher allows", async () => {
  const ask = async (access: RobotAccess[]) => {
    const steps: RobotStepInput[] = [];
    const step = (input: RobotStepInput): Promise<RobotStepResult> => {
      steps.push(structuredClone(input));
      const calls = [
        { id: "1", tool: "distance", args: { angle: 0 } },
        { id: "2", command: "robot distance; ls" },
      ];
      return Promise.resolve({ ok: true, text: "", calls: steps.length === 1 ? calls : [] });
    };
    const session = await RobotSession.open({
      activity: { ...activity, access },
      code: "x",
      storageKey: "x",
      step,
    });
    const stop = fastClock(session);
    await session.send("Measure!");
    const student = await session.runInTerminal("robot distance");
    stop();
    expect(student.stdout).toBe("5.00\n");
    const { messages } = RobotStepInput.parse(steps[1]);
    return messages.flatMap((m) => (m.role === "output" ? [m.text] : []));
  };
  const works = '{"distance":5,"hit":false}';
  expect(await ask(["tools"])).toEqual([
    works,
    expect.stringMatching(/robot: command not found[\s\S]*MISSION.md/),
  ]);
  expect(await ask(["cli"])).toEqual([
    expect.stringContaining("there is no tool"),
    expect.stringMatching(/^5\.00[\s\S]*MISSION.md/),
  ]);
  expect((await ask(["tools", "cli"]))[0]).toBe(works);
});
