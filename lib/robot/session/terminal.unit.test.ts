import { beforeEach, describe, expect, it, vi } from "vitest";
import { clock } from "@/robot-package/src/core/world-clock";
import { minutes, writtenCall } from "./chat";
import { bash, fakeStorage, lastResult, openSession } from "./test-session";

// The student's side of a session: test drives, files, and what a reload keeps.

let storage: Record<string, string>;
beforeEach(() => {
  storage = fakeStorage();
});

describe("a test drive", () => {
  it("shows its path and leaves readings on the map, and `robot home` ends it", async () => {
    const { session } = await openSession();
    const { stdout } = await session.runInTerminal("robot drive 5; robot distance; robot distance");
    expect(stdout).toMatch(/^drove 5\.0 m\n([34]\.\d\d\n){2}$/);
    expect(session.testDrive).toBe(true);
    expect(session.path.length).toBeGreaterThan(10);
    // Two readings of the same place are one dot.
    expect(session.readings).toEqual([[expect.closeTo(0, 1), expect.closeTo(9, 1)]]);

    await session.runInTerminal("robot home");
    expect(session.testDrive).toBe(false);
    expect(session.path).toEqual([]);
    expect(session.readings).toHaveLength(1);
    session.clearReadings();
    expect(session.readings).toEqual([]);
  });

  it("names the drive that a command is busy with", async () => {
    const { session } = await openSession({ stopped: true });
    const seen = new Set<string | null>();
    session.subscribe(() => seen.add(session.terminalDrive));
    const timer = setInterval(() => session.advance(1), 0);
    await session.runInTerminal("robot gps; robot drive 2 --steer 5");
    clearInterval(timer);
    expect([...seen]).toEqual(expect.arrayContaining(["robot drive 2 --steer 5", null]));
    expect([...seen]).not.toContain("robot gps");
    expect(session.terminalDrive).toBeNull();
  });

  it("turns on the spot only when the activity allows it", async () => {
    const turn = async (turn_on_spot: boolean) => {
      const { session } = await openSession({ activity: { turn_on_spot } });
      return (await session.runInTerminal("robot turn 90; robot compass")).stdout;
    };
    expect(await turn(true)).toBe("turned 90 degrees\n90\n");
    expect(await turn(false)).toMatch(/cannot turn on the spot[\s\S]*\n0\n$/);
  });
});

describe("help", () => {
  it("names only what the activity allows and fits into a small terminal", async () => {
    const help = async (...robot_access: string[]) => {
      const { session } = await openSession({ activity: { robot_access } });
      const { stdout } = await session.runInTerminal("help");
      expect(Math.max(...stdout.split("\n").map((line) => line.length))).toBeLessThanOrEqual(70);
      return stdout;
    };
    expect(await help("cli")).toMatch(/same command "robot"/);
    expect(await help("cli")).not.toMatch(/JavaScript|call tools/);
    expect(await help("tools", "node")).toMatch(/call tools[\s\S]*JavaScript/);
  });

  it("offers `tools` only when the agent has them", async () => {
    const tools = async (access: string) => {
      const { session } = await openSession({ activity: { robot_access: [access] } });
      return (await session.runInTerminal("tools")).stdout;
    };
    expect(JSON.parse(await tools("tools"))[0]).toMatchObject({ function: { name: "drive" } });
    expect(await tools("cli")).toContain("command not found");
  });
});

describe("the files", () => {
  it("go back to their first state, but not while the agent works", async () => {
    const { session } = await openSession({ replies: ["never"] });
    const first = await session.disk.files();
    await session.runInTerminal(
      "echo x > AGENTS.md; rm -r scripts; mkdir -p a/b; echo y > a/b/c.txt; echo z > .hidden",
    );
    expect(await session.newFiles()).toEqual([".hidden", "a/b/c.txt"]);
    expect(await session.resetFiles()).toBeNull();
    expect(await session.disk.files()).toEqual(first);
    expect((await session.runInTerminal("ls -A; cat MISSION.md")).stdout).toBe(
      "AGENTS.md\nMISSION.md\nscripts\n# Test robot\n\nMISSION-MARKER\n",
    );

    await session.runInTerminal("echo x > new.txt");
    void session.send("Hi");
    expect(await session.resetFiles()).toContain("Wait");
    expect(await session.newFiles()).toEqual(["new.txt"]);
    session.stopAgent();
  });

  it("are restored by `restore`, which keeps new ones", async () => {
    const { session } = await openSession();
    const { stdout } = await session.runInTerminal("rm AGENTS.md; echo x > new.txt; restore");
    expect(stdout).toBe("Back to their first version: AGENTS.md, scripts/go.sh\n");
    expect(Object.keys(await session.disk.files())).toEqual([
      "AGENTS.md",
      "new.txt",
      "scripts/go.sh",
    ]);
  });

  it("can be uploaded, as text with Unix line endings", async () => {
    const { session } = await openSession();
    expect(await session.upload([new File(["a\r\nb\r\n"], "my script.sh")])).toBeNull();
    expect(await session.disk.read("my_script.sh")).toBe("a\nb\n");
    expect(await session.upload([new File(["\u0000"], "x.png")])).toContain("not a text file");
    expect(await session.upload([new File(["x".repeat(100_001)], "x.txt")])).toContain("larger");
    expect(await session.upload([new File(["x".repeat(99_999)], "x.txt")])).toContain("full");
    expect(await session.upload([new File(["x"], "MISSION.md")])).toContain("read-only");
  });

  it("are edited until the editor closes; a refused save says why", async () => {
    const { session } = await openSession();
    let closed = false;
    const save = async (text: string) => {
      if (text === "bad") throw new Error("the disk is full");
    };
    void session.edit("/home/robot/scripts/go.sh", "old", save).then(() => {
      closed = true;
    });
    expect(session.editor).toMatchObject({
      path: "scripts/go.sh",
      content: "old",
      readOnly: false,
    });
    expect(await session.editor?.save("new")).toBeNull();
    expect(await session.editor?.save("bad")).toBe("the disk is full");
    session.editor?.close();
    await vi.waitFor(() => expect(closed).toBe(true));
    expect(session.editor).toBeNull();
    void session.edit("/home/robot/MISSION.md", "", save);
    expect(session.editor).toMatchObject({ readOnly: true });
  });
});

describe("a reload", () => {
  /** What the page does when it is closed. */
  const save = (session: object) => (session as { save: () => Promise<void> }).save();

  it("keeps files, chat, readings and pictures", async () => {
    const { session } = await openSession({ replies: ["Hello!"] });
    await session.runInTerminal("echo x > new.txt; robot photo; robot drive 5; robot distance");
    await session.send("Hi");
    await save(session);
    expect(Object.keys(storage)).toEqual(["robot"]);

    const { session: after, steps } = await openSession();
    expect(await after.disk.files()).toEqual(await session.disk.files());
    expect(after.items).toEqual(JSON.parse(JSON.stringify(session.items)));
    expect(after.readings).toHaveLength(1);
    expect(after.readings).toEqual(session.readings);
    expect(after.pictures).toEqual(session.pictures);
    // A test drive is over with the reload.
    expect(after.path).toEqual([]);
    await after.send("Again");
    expect(steps[0]?.messages.map((message) => message.role)).toEqual(["user", "agent", "user"]);
    expect(new Set(after.items.map((item) => item.id)).size).toBe(after.items.length);
  });

  it("keeps scripts executable, also after `restore`", async () => {
    const { session } = await openSession();
    await session.runInTerminal("echo 'echo hi' > scripts/new.sh; chmod +x scripts/*.sh");
    await save(session);

    const { session: after } = await openSession();
    const { stdout } = await after.runInTerminal(
      "restore > /dev/null; ./scripts/new.sh; stat -c %a scripts/go.sh AGENTS.md",
    );
    expect(stdout).toBe("hi\n755\n644\n");
  });

  it("ends a running mission as failed", async () => {
    const { session } = await openSession({
      activity: { mission_minutes: 60 },
      replies: [bash("robot drive 3; while true; do sleep 1; done"), "never"],
    });
    void session.startMission("Go!");
    await vi.waitFor(() => expect(session.robot.position[1]).toBeGreaterThan(1), { interval: 1 });
    await save(session);

    const { session: after, steps } = await openSession();
    expect(after.mission).toBeNull();
    expect(lastResult(after)).toMatchObject({
      mission: 1,
      passed: false,
      reason: "The page was closed or reloaded.",
    });
    expect(after.path.length).toBeGreaterThan(1);
    await after.send("What happened?");
    // The interrupted call has an answer, or the model's provider would refuse the rest.
    expect(steps[0]?.messages.map((message) => message.role)).toEqual([
      "user",
      "agent",
      "output",
      "user",
      "user",
    ]);
  });

  it("starts anew when the storage cannot be read or written", async () => {
    storage.robot = "{broken";
    const { session } = await openSession();
    expect(session.items).toEqual([]);
    const fail = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: fail, setItem: fail });
    const { session: blocked } = await openSession();
    await expect(save(blocked)).resolves.toBeUndefined();
    expect(await blocked.disk.read("AGENTS.md")).toBe("AGENTS-MARKER\n");
  });
});

it("clears the chat for a new conversation; the files stay", async () => {
  const { session, steps } = await openSession();
  await session.runInTerminal("echo x > new.txt; robot photo");
  await session.send("Hi");
  session.newConversation();
  expect([session.items, session.messages, session.pictures]).toEqual([[], [], {}]);
  expect(await session.disk.read("new.txt")).toBe("x\n");
  await session.send("Hello");
  expect(steps[1]?.messages).toHaveLength(1);
});

it("writes times and tool calls as students read them", () => {
  expect([clock(125.9), clock(-1), minutes(60), minutes(150)]).toEqual([
    "2:05",
    "0:00",
    "1 minute",
    "2.5 minutes",
  ]);
  expect(writtenCall({ tool: "drive", args: { metres: 2, steer: -10 } })).toBe(
    "drive(metres: 2, steer: -10)",
  );
});
