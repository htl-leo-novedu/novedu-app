import { describe, expect, it, vi } from "vitest";
import { type CommandHost, robotCommand, robotTool, robotTools } from "./commands";
import type { RobotPhysics } from "./robot";

function fakeHost(host: Partial<CommandHost> = {}, robot: Partial<RobotPhysics> = {}) {
  const driveBy = async (metres: number) => ({ end: "done" as const, distance: metres });
  return {
    robot: { position: [1.234, -0.001], heading: 359.7, tagInRange: null, driveBy, ...robot },
    turnOnSpot: false,
    night: false,
    driveRefusal: () => null,
    measureDistance: () => ({ from: [0, 0], to: [0, 5], distance: 5, hit: false }),
    takePhoto: async () => null,
    readTag: () => "CODE",
    mission: () => null,
    sleep: async () => {},
    ...host,
  } as CommandHost;
}

const run = (line: string, host?: Partial<CommandHost>, robot?: Partial<RobotPhysics>) =>
  robotCommand(line.split(" ").filter(Boolean), fakeHost(host, robot));

describe("robot", () => {
  it("explains itself, and home only to the one who has it", async () => {
    const { stdout, exitCode } = await run("--help");
    expect(exitCode).toBe(0);
    expect(stdout).toMatch(/drive <metres> +Drive along/);
    expect(stdout).not.toContain("home");
    expect((await run("", { home: () => null })).stdout).toContain("home");
    for (const line of ["drive --help", "drive -h", "help drive", "--help drive"]) {
      expect((await run(line)).stdout).toContain("--steer <degrees>");
    }
    expect((await run("home")).stderr).toContain('unknown command "home"');
  });

  it("fits into the terminal of a small screen", async () => {
    const names = [
      "",
      "drive",
      "gps",
      "compass",
      "distance",
      "photo",
      "nfc",
      "status",
      "home",
      "turn",
      "light",
    ];
    for (const name of names) {
      const { stdout } = await run(`${name} --help`, {
        home: () => null,
        turnOnSpot: true,
        night: true,
      });
      expect(stdout).toContain("Usage: robot");
      expect(Math.max(...stdout.split("\n").map((line) => line.length))).toBeLessThanOrEqual(68);
    }
  });

  it("reads metres and options in any order", async () => {
    const driveBy = vi.fn(async () => ({ end: "done" as const, distance: 3.5 }));
    await run("drive --steer -20 3.5", {}, { driveBy });
    await run("-o json drive -2 --speed=0.5", {}, { driveBy });
    expect(driveBy.mock.calls).toEqual([
      [3.5, -20, 1],
      [-2, 0, 0.5],
    ]);
  });

  it.each([
    ["drive", "how many metres"],
    ["drive abc", '"abc" is not a number'],
    ["drive 5 6", 'unexpected "6"'],
    ["drive 5 --steer 45", "--steer must be"],
    ["drive 5 --steer", '"" is not a number'],
    ["drive 5 --speed -1", "--speed must be"],
    ["drive 5 --angle 3", "unknown option --angle"],
    ["distance --angle 400", "--angle must be"],
    ["gps -x 1", "unknown option -x"],
    ["gps -o xml", "text or json"],
    ["photo", "camera does not work"],
    ["nfc write", "the only action is read"],
    ["fly", 'unknown command "fly"'],
  ])("explains what is wrong with %s", async (line, why) => {
    const text = await run(line);
    expect(text).toMatchObject({ stdout: "", exitCode: 1 });
    expect(text.stderr).toContain(why);
    if (line.includes("-o")) return;
    const json = await run(`${line.replace(/--steer$/, "--steer=")} -o json`);
    expect(json).toMatchObject({ stderr: "", exitCode: 1 });
    expect(JSON.parse(json.stdout).error).toContain(why);
  });

  it("answers as text and as JSON", async () => {
    const mission = () => ({ number: 2, secondsLeft: 125.7 });
    expect((await run("gps")).stdout).toBe("1.23,0.00\n");
    expect((await run("gps --output-format json")).stdout).toBe('{"x":1.23,"y":0}\n');
    expect((await run("nfc read -o json", {}, { tagInRange: "A" })).stdout).toBe(
      '{"code":"CODE"}\n',
    );
    expect((await run("status", { mission })).stdout).toBe(
      "mission: 2, 2:05 minutes left\nposition: 1.23,0.00\nheading: 0\n" +
        "distance ahead: 5.00\ntag in reach: no\n",
    );
    expect(JSON.parse((await run("status -o json")).stdout)).toEqual({
      mission: null,
      secondsLeft: null,
      x: 1.23,
      y: 0,
      heading: 0,
      distance: 5,
      hit: false,
      tagInReach: false,
    });
  });

  it("reports a bump as a result with exit code 1", async () => {
    const driveBy = async () => ({ end: "bump" as const, distance: 3.21, side: "front" as const });
    expect(await run("drive 9", {}, { driveBy })).toEqual({
      stdout: "BUMP at the front after 3.2 m. The robot stopped.\n",
      stderr: "",
      exitCode: 1,
    });
    expect(await run("drive 9 -o json", {}, { driveBy })).toMatchObject({
      stdout: '{"result":"bump","driven":3.21,"side":"front"}\n',
      exitCode: 1,
    });
  });
});

describe("turn", () => {
  const turnBy = vi.fn(async (degrees: number) => ({ end: "done" as const, distance: degrees }));
  const turning = { turnOnSpot: true };

  it("exists only when the activity allows it", async () => {
    expect((await run("--help")).stdout).not.toContain("turn <degrees>");
    for (const line of ["turn 90", "turn --help", "help turn"]) {
      expect((await run(line)).stderr).toContain("this robot cannot turn on the spot");
    }
    expect((await run("--help", turning)).stdout).toContain("turn <degrees>");
    const names = (on: boolean) =>
      robotTools({ turnOnSpot: on, night: false }).map((tool) => tool.function.name);
    expect(names(false)).not.toContain("turn");
    expect(names(true)).toContain("turn");
    expect(names(true)).not.toContain("home");
  });

  it("answers as text, as JSON and as a tool", async () => {
    expect((await run("turn -45", turning, { turnBy })).stdout).toBe("turned -45 degrees\n");
    const host = fakeHost(turning, { turnBy });
    const { stdout } = await robotTool("turn", { degrees: 90 }, host);
    expect(JSON.parse(stdout)).toEqual({ result: "done", turned: 90 });
    const bump = async () => ({ end: "bump" as const, distance: -12.4, side: "left" as const });
    expect(await run("turn -90", turning, { turnBy: bump })).toMatchObject({
      stdout: "BUMP at the left after 12 degrees. The robot stopped.\n",
      exitCode: 1,
    });
  });

  it.each([
    ["turn", "how many degrees"],
    ["turn 400", "between -360 and 360"],
    ["turn 90 --speed 1", "unknown option --speed"],
  ])("explains what is wrong with %s", async (line, why) => {
    expect((await run(line, turning, { turnBy })).stderr).toContain(why);
  });
});

describe("light", () => {
  const night = { night: true };

  it("exists only at night", async () => {
    expect((await run("--help")).stdout).not.toContain("light");
    expect((await run("light 0")).stderr).toContain("this robot has no light");
    expect((await run("--help", night)).stdout).toMatch(/light <degrees\|off> +Point the light/);
    const light = robotTools({ turnOnSpot: false, night: true }).find(
      (tool) => tool.function.name === "light",
    );
    // A string, so that the model can also say "off".
    expect(light?.function.parameters).toMatchObject({
      properties: { degrees: { type: "string" } },
      required: ["degrees"],
    });
  });

  it("points, and goes off, as a command and as a tool", async () => {
    const host = fakeHost(night, { light: null });
    const line = async (args: string) => (await robotCommand(args.split(" "), host)).stdout;
    expect(await line("light -30")).toBe("light on, pointing to -30 degrees\n");
    expect(host.robot.light).toBe(-30);
    expect(await line("light off")).toBe("light off\n");
    expect(host.robot.light).toBeNull();
    for (const degrees of [90, "90"]) {
      expect(JSON.parse((await robotTool("light", { degrees }, host)).stdout)).toEqual({
        light: 90,
      });
    }
    expect(JSON.parse((await robotTool("light", { degrees: "off" }, host)).stdout)).toEqual({
      light: null,
    });
  });

  it.each([
    ["light", "how many degrees"],
    ["light on", '"on" is not a number'],
    ["light 400", "between -360 and 360"],
  ])("explains what is wrong with %s", async (line, why) => {
    expect((await run(line, night)).stderr).toContain(why);
  });
});

it("0 metres and 0 degrees succeed as a command and as a tool", async () => {
  const nothing = async () => ({ end: "done" as const, distance: 0 });
  const host = fakeHost({ turnOnSpot: true }, { driveBy: nothing, turnBy: nothing });
  for (const [line, name, args, text, data] of [
    ["drive 0", "drive", { metres: 0 }, "drove 0.0 m\n", { result: "done", driven: 0 }],
    ["turn 0", "turn", { degrees: 0 }, "turned 0 degrees\n", { result: "done", turned: 0 }],
  ] as const) {
    expect(await robotCommand(line.split(" "), host)).toMatchObject({ stdout: text, exitCode: 0 });
    const tool = await robotTool(name, args, host);
    expect(JSON.parse(tool.stdout)).toEqual(data);
  }
});

describe("the tools", () => {
  const plain = { turnOnSpot: false, night: false };

  it("offer every command of the agent in the words of --help", async () => {
    expect(robotTools(plain).map((tool) => tool.function.name)).toEqual([
      "drive",
      "gps",
      "compass",
      "distance",
      "photo",
      "nfc_read",
      "status",
    ]);
    const [drive] = robotTools(plain);
    expect(drive?.function.parameters).toMatchObject({
      properties: { metres: {}, steer: {}, speed: {} },
      required: ["metres"],
    });
    const help = (await run("drive --help")).stdout.replace(/\s+/g, " ");
    expect(help).toContain(drive?.function.description.split(" Returns JSON")[0]);
  });

  it("do the same as the command and answer in JSON", async () => {
    const driveBy = vi.fn(async () => ({ end: "done" as const, distance: -2 }));
    const host = fakeHost({}, { driveBy, tagInRange: "A" });
    const tool = async (name: string, args = {}) =>
      JSON.parse((await robotTool(name, args, host)).stdout);
    expect(await tool("drive", { metres: -2, steer: -10, speed: null })).toEqual({
      result: "done",
      driven: -2,
    });
    expect(driveBy).toHaveBeenCalledWith(-2, -10, 1);
    expect(await tool("nfc_read")).toEqual({ code: "CODE" });
  });

  it.each([
    ["drive", {}, "how many metres"],
    ["drive", { metres: 1, steer: 90 }, "--steer must be"],
    ["drive", { metres: 1, angle: 90 }, "unknown option --angle"],
    ["distance", { angle: "left" }, '"left" is not a number'],
    ["home", {}, 'no tool "home"'],
  ])("explain what is wrong with %s %o", async (name, args, why) => {
    const { stdout, exitCode } = await robotTool(name, args, fakeHost());
    expect(exitCode).toBe(1);
    expect(JSON.parse(stdout).error).toContain(why);
  });
});
