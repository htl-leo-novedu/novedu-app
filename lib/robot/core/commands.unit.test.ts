import { describe, expect, it, vi } from "vitest";
import { type CommandHost, robotCommand } from "./commands";
import type { Robot } from "./robot";

function run(line: string, host: Partial<CommandHost> = {}, robot: Partial<Robot> = {}) {
  const driveBy = async (metres: number) => ({ end: "done" as const, distance: metres });
  return robotCommand(line.split(" ").filter(Boolean), {
    robot: { position: [1.234, -0.001], heading: 359.7, tagInRange: null, driveBy, ...robot },
    driveRefusal: () => null,
    measureDistance: () => ({ from: [0, 0], to: [0, 5], distance: 5, hit: false }),
    takePhoto: async () => null,
    readTag: () => "CODE",
    mission: () => null,
    tick: async () => {},
    ...host,
  } as CommandHost);
}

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
    const names = ["", "drive", "gps", "compass", "distance", "photo", "nfc", "status", "home"];
    for (const name of names) {
      const { stdout } = await run(`${name} --help`, { home: () => null });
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
    ["distance --angle 200", "--angle must be"],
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
