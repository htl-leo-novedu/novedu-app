import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RobotStepResult } from "../server/actions";
import { bash, fakeStorage, lastResult, openSession, outputs } from "./test-session";

// What happens on a mission, played with the real robot, shell and disk.

vi.mock("./quickjs", async () => {
  const wasm = await WebAssembly.compile(readFileSync("node_modules/quickjs-wasi/quickjs.wasm"));
  return { compileQuickJs: async () => wasm };
});

beforeEach(() => {
  fakeStorage();
});

const FETCH_CODE = `robot drive 3
code=$(robot nfc read)
echo "[\\"$code\\"]" > codes.json
robot drive -3`;

describe("a mission", () => {
  it("succeeds when the robot comes back with the codes", async () => {
    const { session, steps } = await openSession({ replies: [bash(FETCH_CODE), "I am back."] });
    await session.startMission("Get the code!");
    await vi.waitFor(() => expect(session.mission).toBeNull());

    expect(lastResult(session)).toMatchObject({
      mission: 1,
      passed: true,
      reason: "Mission accomplished.",
      goals: [{ passed: true }],
    });
    expect(session.busy).toBe(false);
    expect(steps[0]?.messages).toEqual([
      { role: "user", text: expect.stringMatching(/^\[Mission 1 starts\.[\s\S]*Get the code!$/) },
    ]);
    // The agent hears of the tag it came near to.
    expect(outputs(steps[1])[0]).toMatch(/\[sensor\] 0:0\d An NFC tag is in reach/);
    // The map keeps the path and the tag, the robot stands at the base again.
    expect(Math.max(...session.path.map(([, y]) => y))).toBeCloseTo(3, 0);
    expect(session.readTags).toEqual(new Set(["A"]));
    expect(session.robot.position[1]).toBeCloseTo(0, 1);
  });

  it("fails without the codes and tells the agent why", async () => {
    const { session, steps } = await openSession({
      replies: [bash("robot drive 3; robot drive -3"), "I am back."],
    });
    await session.startMission("Go!");
    await vi.waitFor(() => expect(session.mission).toBeNull());
    expect(lastResult(session)).toMatchObject({
      passed: false,
      reason: "The robot came back, but the goal is not reached.",
      goals: [{ passed: false, detail: "codes.json does not exist." }],
    });
    await session.send("What went wrong?");
    expect(steps[2]?.messages.at(-2)).toMatchObject({
      role: "user",
      text: expect.stringMatching(/^\[Mission 1 ended after .*failed.*codes\.json does not exist/),
    });
  });

  it("gives the tags new codes every time, other ones than a test drive", async () => {
    const { session } = await openSession({
      replies: [bash(FETCH_CODE), "Back.", bash(FETCH_CODE), "Back."],
    });
    await session.runInTerminal(FETCH_CODE);
    const codes = [await session.disk.read("codes.json")];
    for (let i = 0; i < 2; i++) {
      await session.startMission("Go!");
      await vi.waitFor(() => expect(session.mission).toBeNull());
      codes.push(await session.disk.read("codes.json"));
    }
    expect(codes[0]).toBe('["TEST-A"]\n');
    expect(new Set(codes).size).toBe(3);
    expect(session.missions).toBe(2);
  });

  it("reads the text of a tag, and bumps into a billboard", async () => {
    const world = {
      area: { from: [-5, -5], to: [15, 15] },
      tags: { A: { at: [0, 4], hidden: true, text: "Go to 10, 0" } },
      billboards: [{ at: [0, 6], text: "x" }],
    };
    const { session, steps } = await openSession({
      activity: { world },
      replies: [bash("robot drive 3; robot nfc read; robot drive 5"), "never"],
    });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(steps).toHaveLength(2));
    expect(outputs(steps[1])[0]).toMatch(/Go to 10, 0\nBUMP at the front/);
    // The robot notices a hidden tag, but nothing tells its name or place.
    expect(outputs(steps[1])[0]).toContain("An NFC tag is in reach");
  });

  it("starts without the earlier conversation", async () => {
    const { session, steps } = await openSession({ replies: ["Hello!", "never"] });
    await session.send("The secret word is Tulip.");
    void session.startMission("Go!");
    await vi.waitFor(() => expect(steps).toHaveLength(2));
    expect(steps[1]?.messages).toHaveLength(1);
    expect(JSON.stringify(steps[1])).not.toContain("Tulip");
    expect(session.items.slice(0, 4).map((item) => item.kind)).toEqual([
      "student",
      "agent",
      "fresh",
      "mission",
    ]);
  });

  it("does not end at the base before the robot has left it", async () => {
    const { session, steps } = await openSession({ replies: ["Ready.", "never"] });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(steps).toHaveLength(2));
    expect(session.mission).not.toBeNull();
    expect(steps[1]?.messages.at(-1)).toMatchObject({
      text: expect.stringMatching(/not moved for 20 seconds[\s\S]*You are still at the base/),
    });
  });

  it("ends by itself when the student wrote no message and the agent has nothing to do", async () => {
    const { session, steps } = await openSession({
      activity: { files: {} },
      replies: ["Nothing to do.", "Nothing."],
    });
    await session.startMission("");
    await vi.waitFor(() => expect(session.mission).toBeNull());
    // Asked once more after it stood still, then the mission is over.
    expect(steps).toHaveLength(2);
    expect(steps[0]).toMatchObject({
      agentsMd: "",
      messages: [
        { role: "user", text: expect.stringMatching(/The student wrote no message\.\]$/) },
      ],
    });
    expect(lastResult(session)).toMatchObject({
      passed: false,
      reason: "The agent had nothing to do, so the robot stayed at the base.",
      goals: [],
    });
    expect(lastResult(session)?.seconds).toBeLessThan(60);
    expect(session.robot.position[1]).toBeCloseTo(0, 1);
  });

  it("wakes an agent that ends its turn away from the base", async () => {
    const { session, steps } = await openSession({
      replies: [bash("robot drive 3"), "Where am I?", "never"],
    });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(steps).toHaveLength(3));
    const event = steps[2]?.messages.at(-1);
    expect(event).toMatchObject({ role: "user", text: expect.stringContaining("not moved for") });
    expect(event).not.toMatchObject({ text: expect.stringContaining("still at the base") });
  });

  it("goes on when the agent drives after it was woken, and ends when it does nothing", async () => {
    const { session, steps } = await openSession({
      replies: [bash("robot drive 3"), "Hm.", bash("robot drive 1"), "I am back.", "I am back."],
    });
    await session.startMission("Go!");
    await vi.waitFor(() => expect(session.mission).toBeNull());
    expect(steps).toHaveLength(5);
    expect(lastResult(session)).toMatchObject({
      passed: false,
      reason: "The robot stopped away from the base, and the agent did nothing more.",
    });
    expect(session.path.at(-1)?.[1]).toBeCloseTo(4, 0);
  });
});

describe("the end of a mission", () => {
  it("comes when the time is up, with a warning one minute before", async () => {
    const { session } = await openSession({
      replies: [bash("robot drive 3; sleep 100"), bash("sleep 100", "2"), bash("sleep 115", "3")],
    });
    await session.startMission("Go!");
    expect(lastResult(session)).toMatchObject({ passed: false, reason: "The time is up." });
    expect(session.items.flatMap((item) => (item.kind === "event" ? [item.text] : []))).toEqual([
      "An NFC tag is in reach",
      "2 minutes have passed, 3 minutes left",
      "1 minute left",
    ]);
    expect(session.items.findLast((item) => item.kind === "command")).toMatchObject({
      output: "(stopped)",
    });
  });

  it("comes when the student cancels it; the files stay", async () => {
    const { session } = await openSession({
      replies: [bash("echo x > note.txt; robot drive 3; sleep 60"), "never"],
    });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(session.robot.position[1]).toBeGreaterThan(1), { interval: 1 });
    session.cancelMission();
    await vi.waitFor(() => expect(session.mission).toBeNull());
    expect(lastResult(session)).toMatchObject({ reason: "You cancelled the mission.", goals: [] });
    expect(await session.disk.read("note.txt")).toBe("x\n");
    expect(session.robot.driving).toBe(false);
  });

  it("leaves no sensor message for the talk after it", async () => {
    const { session, steps } = await openSession({
      replies: [bash("robot drive 3; sleep 60"), bash("ls")],
    });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(session.items.some(({ kind }) => kind === "event")).toBe(true));
    session.cancelMission();
    await session.send("What did you see?");
    expect(outputs(steps.at(-1)).at(-1)).toBe("AGENTS.md\nMISSION.md\nscripts");
  });

  it("comes when the model does not work", async () => {
    const refused = { ok: false, reason: "refused", message: "No." } as const;
    const { session } = await openSession({ replies: [refused] });
    await session.startMission("Go!");
    await vi.waitFor(() => expect(session.mission).toBeNull());
    expect(lastResult(session)).toMatchObject({ reason: "The agent could not work." });
    expect(session.busy).toBe(false);
  });
});

it("tells the agent of a bump, even in a command that never ends", async () => {
  const { session, steps } = await openSession({
    replies: [bash("robot drive -10; while true; do sleep 1; robot gps; done"), "never"],
  });
  void session.startMission("Go!");
  await vi.waitFor(() => expect(steps).toHaveLength(2), { timeout: 4000 });
  expect(outputs(steps[1])[0]).toMatch(/stopped after 2 minutes[\s\S]*Bump at the back/);
  expect(session.mission?.seconds).toBeGreaterThan(119);
});

it("says how far a tool call got when it takes too long", async () => {
  const { session, steps } = await openSession({
    activity: {
      robot_access: ["tools"],
      world: { area: { from: [-5, -5], to: [5, 100] }, tags: { A: [0, 4] } },
    },
    replies: [[{ id: "1", tool: "drive", args: { metres: 90, speed: 0.5 } }], "never"],
  });
  void session.startMission("Go!");
  await vi.waitFor(() => expect(steps).toHaveLength(2), { timeout: 4000 });
  expect(outputs(steps[1])[0]).toMatch(/^\{"result":"stopped","driven":6\d/);
});

it("tells the running mission to a new conversation when the old one is full", async () => {
  const long = bash(`echo ${"x".repeat(20_000)} > /dev/null`);
  const { session, steps } = await openSession({ replies: [long, long, long, "never"] });
  void session.startMission("Find the tulip!");
  await vi.waitFor(() => expect(steps).toHaveLength(4));
  expect(steps[3]?.messages).toEqual([
    {
      role: "user",
      text: expect.stringMatching(
        /Mission 1 starts[\s\S]*Find the tulip![\s\S]*the old one was full[\s\S]*minutes are left/,
      ),
    },
  ]);
});

describe("while the robot is away, the student", () => {
  const away = async () => {
    const opened = await openSession({
      activity: { robot_access: ["cli", "node"], mission_minutes: 60 },
      replies: [bash("robot drive 3; while true; do sleep 1; done"), "never"],
    });
    void opened.session.startMission("Go!");
    await vi.waitFor(() => expect(opened.session.robot.position[1]).toBeGreaterThan(2.5));
    return opened;
  };

  it("cannot change files", async () => {
    const { session } = await away();
    const { stdout } = await session.runInTerminal("echo x > AGENTS.md; rm -r scripts; restore");
    expect(stdout).toContain("Permission denied");
    expect(stdout).toContain("restore: read-only until the robot is back");
    expect(await session.disk.read("AGENTS.md")).toBe("AGENTS-MARKER\n");
    expect(await session.disk.read("scripts/go.sh")).not.toBeNull();
    expect(await session.upload([new File(["x"], "x.txt")])).toContain("back at the base");
    expect(await session.resetFiles()).toContain("Wait");
    void session.edit("/home/robot/AGENTS.md", "", async () => {});
    expect(session.editor?.readOnly).toBe(true);
  });

  it("cannot drive, stop or fetch the robot, or talk to the agent", async () => {
    const { session, steps } = await away();
    const { stdout } = await session.runInTerminal("robot drive 1; robot home");
    expect(stdout).toContain("the agent is driving");
    expect(stdout).toContain("the robot is on a mission");
    const stop = vi.spyOn(session.robot, "stop");
    const script = 'import { connect } from "@novedu/robot"; await (await connect()).stop();';
    expect((await session.runInTerminal(`node -e '${script}'`)).stdout).toContain(
      "robot.stop: the agent is driving",
    );
    expect(stop).not.toHaveBeenCalled();
    const asked = steps.length;
    await session.send("Turn around!");
    session.stopAgent();
    session.newConversation();
    expect(steps.length).toBeLessThanOrEqual(asked + 1);
    expect(JSON.stringify(session.messages)).not.toContain("Turn around!");
    expect(session.mission).not.toBeNull();
    expect(session.items.length).toBeGreaterThan(0);
  });
});

describe("the tokens of a mission", () => {
  const tokens = { input: 100, cached: 40, output: 20 };
  const answer = (text: string, command?: string): RobotStepResult => ({
    ok: true,
    text,
    calls: command ? bash(command) : [],
    tokens,
  });

  it("are summed up over its steps, without the talk at the base", async () => {
    const { session } = await openSession({
      replies: [
        answer("Hello!"),
        answer("", FETCH_CODE),
        { ok: false, reason: "failed", message: "Unreadable.", tokens },
        answer("I am back."),
        answer("It went well."),
        answer("", "robot drive 3; robot drive -3"),
        answer("I am back."),
      ],
    });
    await session.send("Hi");
    await session.startMission("Go!");
    await vi.waitFor(() => expect(session.mission).toBeNull());
    await session.send("How was it?");
    const first = { toolCalls: 1, input: 300, cached: 120, output: 60 };
    expect(lastResult(session)).toMatchObject({ passed: true, tokens: first });

    await session.startMission("Go again!");
    await vi.waitFor(() => expect(session.mission).toBeNull());
    expect(session.items.filter((item) => item.kind === "result")).toMatchObject([
      { passed: true, tokens: first },
      { passed: false, tokens: { toolCalls: 1, input: 200, cached: 80, output: 40 } },
    ]);
  });

  it("include a step that was still running when the mission ended", async () => {
    let finish = (_: RobotStepResult) => {};
    const late = new Promise<RobotStepResult>((resolve) => {
      finish = resolve;
    });
    const { session, steps } = await openSession({ replies: [answer("", "ls"), late] });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(steps).toHaveLength(2));
    session.cancelMission();
    await vi.waitFor(() => expect(session.mission).toBeNull());
    expect(lastResult(session)).toMatchObject({
      passed: false,
      tokens: { toolCalls: 1, input: 100 },
    });
    // Its command never runs, so it does not count.
    finish(answer("Too late.", "pwd"));
    await vi.waitFor(() =>
      expect(lastResult(session)).toMatchObject({ tokens: { toolCalls: 1, input: 200 } }),
    );
    expect(JSON.stringify(session.items)).not.toContain("Too late.");
  });

  it("survive a reload that ends the mission", async () => {
    vi.stubGlobal("window", { addEventListener: vi.fn(), removeEventListener: vi.fn() });
    const { session, steps } = await openSession({ replies: [answer("", "ls"), "never"] });
    const leave = session.run();
    void session.startMission("Go!");
    await vi.waitFor(() => expect(steps).toHaveLength(2));
    leave();
    await vi.waitFor(async () => {
      const { session: reloaded } = await openSession({ stopped: true });
      expect(lastResult(reloaded)).toMatchObject({
        passed: false,
        tokens: { toolCalls: 1, input: 100 },
      });
    });
  });
});
