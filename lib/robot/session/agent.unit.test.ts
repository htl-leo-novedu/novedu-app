import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_CONVERSATION_CHARS } from "../core/messages";
import { type RobotSession, SPEEDS } from "./session";
import { bash, fakeStorage, openSession, outputs, shotAt } from "./test-session";

// The agent's loop, with a scripted model on a fast clock. The mission rules are in
// mission.unit.test.ts, the student's side in terminal.unit.test.ts.

vi.mock("./quickjs", async () => {
  const wasm = await WebAssembly.compile(readFileSync("node_modules/quickjs-wasi/quickjs.wasm"));
  return { compileQuickJs: async () => wasm };
});

beforeEach(() => {
  fakeStorage();
});

const kinds = (session: RobotSession) => session.items.map((item) => item.kind);

describe("a turn at the base", () => {
  it("runs the calls of the model until it answers with text only", async () => {
    const { session, steps } = await openSession({
      replies: [
        { ok: true, text: "I look.", calls: bash("ls") },
        bash("cat nothing.txt", "2"),
        "There are two files.",
      ],
    });
    await session.send("What do you have?");
    expect(steps).toHaveLength(3);
    expect(steps[0]).toMatchObject({ code: "a1b2c3d4e5", agentsMd: "AGENTS-MARKER\n" });
    expect(steps[2]?.messages).toEqual([
      { role: "user", text: "What do you have?" },
      { role: "agent", text: "I look.", calls: bash("ls") },
      { role: "output", id: "1", text: "AGENTS.md\nMISSION.md\nscripts" },
      { role: "agent", text: "", calls: bash("cat nothing.txt", "2") },
      {
        role: "output",
        id: "2",
        text: expect.stringMatching(/No such file[\s\S]*\(exit code 1\)/),
      },
    ]);
    expect(kinds(session)).toEqual(["student", "agent", "command", "command", "agent"]);
    expect(session.items[2]).toMatchObject({ command: "ls", failed: false });
    expect(session.items[3]).toMatchObject({ failed: true });
    expect(session.busy).toBe(false);
  });

  it("does not let the agent drive", async () => {
    const { session, steps } = await openSession({ replies: [bash("robot drive 1")] });
    await session.send("Drive!");
    expect(outputs(steps[1])[0]).toContain("you can drive only on a mission");
    expect(session.robot.position[1]).toBeCloseTo(0, 1);
  });

  it("cuts a long output off", async () => {
    const { session, steps } = await openSession({ replies: [bash("seq 1 5000")] });
    await session.send("Count!");
    expect(outputs(steps[1])[0]).toMatch(/^1\n2\n[\s\S]*\(cut off after 4000 characters\)$/);
  });

  it("stops when the student says so, and leaves a conversation that can go on", async () => {
    const waiting = bash("while true; do sleep 1; done");
    const { session, steps } = await openSession({ replies: [waiting] });
    void session.send("Wait!");
    await vi.waitFor(() => expect(kinds(session)).toContain("command"), { interval: 1 });
    session.stopAgent();
    expect(session.busy).toBe(false);
    expect(session.items.at(-1)).toMatchObject({ output: "(stopped)", failed: true });
    await session.send("Go on.");
    expect(steps[1]?.messages.slice(1)).toEqual([
      { role: "agent", text: "", calls: waiting },
      { role: "output", id: "1", text: "(stopped)" },
      { role: "user", text: "[The student stopped you.]" },
      { role: "user", text: "Go on." },
    ]);
  });

  it("keeps an empty answer out of the conversation, which providers would refuse", async () => {
    const { session, steps } = await openSession({ replies: [bash("ls"), " "] });
    await session.send("Look!");
    await session.send("And?");
    expect(steps[2]?.messages.map((message) => message.role)).toEqual([
      "user",
      "agent",
      "output",
      "user",
    ]);
  });
});

describe("a step that fails", () => {
  const failed = { ok: false, reason: "failed", message: "No answer." } as const;

  it("is tried again twice", async () => {
    const { session, steps } = await openSession({ replies: [failed, failed, "Hello!"] });
    await session.send("Hi");
    expect(steps).toHaveLength(3);
    expect(kinds(session)).toEqual(["student", "agent"]);
  });

  it("is shown when it fails for the third time", async () => {
    const { session, steps } = await openSession({ replies: [failed, failed, failed] });
    await session.send("Hi");
    expect(steps).toHaveLength(3);
    expect(session.items.at(-1)).toMatchObject({ kind: "error", text: "No answer." });
    expect(session.busy).toBe(false);
  });

  it("counts a lost connection as a failure", async () => {
    const { session } = await openSession();
    Object.assign(session, { step: () => Promise.reject(new Error("offline")) });
    await session.send("Hi");
    expect(session.items.at(-1)).toMatchObject({ text: "Novedu cannot be reached." });
  });

  it("is not repeated when the server refuses it", async () => {
    const refused = { ok: false, reason: "refused", message: "The code has ended." } as const;
    const { session, steps } = await openSession({ replies: [refused] });
    await session.send("Hi");
    expect(steps).toHaveLength(1);
    expect(session.items.at(-1)).toMatchObject({ kind: "error", text: "The code has ended." });
  });

  it("takes a blocked message out of the conversation", async () => {
    const blocked = { ok: false, reason: "blocked", message: "BLOCKED" } as const;
    const { session, steps } = await openSession({ replies: [blocked] });
    await session.send("Something bad");
    expect(session.items.at(-1)).toMatchObject({ kind: "blocked", text: "BLOCKED" });
    await session.send("Something nice");
    expect(steps[1]?.messages).toEqual([{ role: "user", text: "Something nice" }]);
  });
});

it("starts a new conversation when the old one is full", async () => {
  const { session, steps } = await openSession();
  await session.send("x".repeat(MAX_CONVERSATION_CHARS / 2));
  expect(session.conversation).toBeCloseTo(0.5, 1);
  await session.send("y".repeat(MAX_CONVERSATION_CHARS / 2));
  expect(steps[1]?.messages).toEqual([{ role: "user", text: expect.stringMatching(/^y+$/) }]);
  expect(session.items).toContainEqual(expect.objectContaining({ kind: "fresh", why: "full" }));
});

it("shows the agent its latest pictures after the outputs of the step", async () => {
  const { session, steps } = await openSession({
    replies: [
      [
        ...bash("for a in 0 10 20 30 40 50; do robot photo --angle $a; done"),
        ...bash("robot photo --angle -90; robot photo --angle x", "2"),
      ],
    ],
  });
  await session.runInTerminal("robot photo");
  await session.send("What do you see?");

  const { messages = [] } = steps[1] ?? {};
  expect(messages.map((message) => message.role)).toEqual([
    "user",
    "agent",
    "output",
    "output",
    ...Array(7).fill("photo"),
  ]);
  expect(messages[3]).toMatchObject({ text: expect.stringContaining('"x" is not a number') });
  // photo-1 is the student's own; photo-2 is the agent's oldest one, which it no longer sees.
  expect(messages[4]).toEqual({ role: "photo", name: "photo-2", at: [0, 0], direction: 0 });
  expect(messages[10]).toMatchObject({ name: "photo-8", direction: 270, image: shotAt(270) });
  expect(session.items.filter((item) => item.kind === "photo")).toHaveLength(8);
});

describe("the light", () => {
  it("shines in its own direction until it is off, and turns with the robot", async () => {
    const { session, lights } = await openSession({
      activity: { night: true, turn_on_spot: true },
    });
    await session.runInTerminal(
      "robot photo; robot light 30; robot photo --angle -90; robot turn 90; robot photo; robot light off; robot photo",
    );
    expect(lights).toEqual([null, 30, 120, null]);
  });

  it("is off when a mission starts, and out of the student's reach then", async () => {
    const { session, lights } = await openSession({
      activity: { night: true },
      replies: [bash("robot photo; robot light 10; robot photo"), "never"],
    });
    await session.runInTerminal("robot light 50");
    void session.startMission("Look.");
    await vi.waitFor(() => expect(lights).toEqual([null, 10]));
    expect((await session.runInTerminal("robot light off")).stdout).toContain(
      "the agent is driving",
    );
    expect(session.robot.light).toBe(10);
    session.cancelMission();
    await vi.waitFor(() => expect(session.robot.light).toBeNull());
  });
});

it("says so when the camera does not work", async () => {
  const { session } = await openSession();
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  Object.assign(session, { openCamera: () => Promise.reject(new Error("no WebGL")) });
  const { stdout } = await session.runInTerminal("robot photo");
  expect(stdout).toContain("the camera does not work in this browser");
});

describe("the ways to reach the robot", () => {
  const ask = async (...robot_access: string[]) => {
    // Not a reload of the session before.
    fakeStorage();
    const { session, steps } = await openSession({
      activity: { robot_access },
      replies: [
        [{ id: "1", tool: "distance", args: { angle: 90 } }, ...bash("robot distance; ls", "2")],
      ],
    });
    await session.send("Measure!");
    // Students can always try the robot themselves.
    expect((await session.runInTerminal("robot distance")).stdout).toBe("5.00\n");
    return outputs(steps[1]);
  };
  const works = '{"distance":5,"hit":false}';

  it("are only the ones that the teacher allows", async () => {
    expect(await ask("tools")).toEqual([
      works,
      expect.stringMatching(/robot: command not found[\s\S]*MISSION.md/),
    ]);
    expect(await ask("cli")).toEqual([
      expect.stringContaining("there is no tool"),
      expect.stringMatching(/^5\.00[\s\S]*MISSION.md/),
    ]);
    expect((await ask("tools", "cli"))[0]).toBe(works);
  });

  it("include JavaScript with the robot library when the teacher allows it", async () => {
    const run = async (access: string) => {
      fakeStorage();
      const { session } = await openSession({ activity: { robot_access: [access] } });
      const { stdout } = await session.runInTerminal(`cat > a.js <<'EOF'
import { connect } from "@novedu/robot";
const robot = await connect();
const { result } = await robot.drive(1);
console.log(result, await robot.distance({ angle: 90 }), await robot.nfc.read());
EOF
node a.js; grep -c "drive(metres" /usr/share/robot/robot.d.ts`);
      return stdout;
    };
    expect(await run("node")).toBe('done {"distance":5,"hit":false} null\n1\n');
    expect(await run("cli")).toMatch(/node: command not found[\s\S]*No such file/);
  });

  it("keep what a script printed when it takes too long", async () => {
    const { session, steps } = await openSession({
      activity: { robot_access: ["node"] },
      replies: [
        bash(`node - <<'EOF'
import { connect } from "@novedu/robot";
const robot = await connect();
console.log("on my way");
for (;;) await robot.sleep(1);
EOF
echo after`),
      ],
    });
    await session.send("Go!");
    expect(outputs(steps[1])).toEqual([
      "on my way\nnode: stopped, it took too long. This is what it printed until then\nafter",
    ]);
  });
});

it("runs the page's clock faster, but not while the agent thinks or a picture is drawn", async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("window", { addEventListener: () => {}, removeEventListener: () => {} });
  try {
    const { session } = await openSession({ stopped: true });
    const advance = vi.spyOn(session, "advance").mockImplementation(() => {});
    const stop = session.run();
    const second = () => {
      now += 1000;
      vi.advanceTimersByTime(8);
      return advance.mock.lastCall?.[0];
    };
    expect(second()).toBe(1);
    session.setSpeed(SPEEDS.at(-1) ?? 0);
    expect(second()).toBe(4);
    session.thinking = true;
    expect(second()).toBe(1);
    session.thinking = false;
    Object.assign(session, { exposing: true });
    expect(second()).toBe(0);
    stop();
  } finally {
    clock.mockRestore();
    vi.useRealTimers();
  }
});
