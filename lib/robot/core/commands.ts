// The robot's shell commands as plain functions, for the agent's shell and the student's
// terminal alike. Who may drive, and which codes the tags carry, is the host's business.

import type { Robot } from "./robot";
import { DEFAULT_SPEED, MAX_SPEED, MAX_STEER_DEGREES } from "./robot";

export interface CommandOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface CommandHost {
  robot: Robot;
  /** Why this caller may not drive now, or null. */
  driveRefusal(): string | null;
  /** Measures the free metres in this direction and notes the reading. */
  measureDistance(angle: number): number;
  /** Takes a picture and answers what to tell about it; throws when the camera does not work. */
  takePhoto(angle: number): Promise<string>;
  /** Reads the tag and notes that it was read. */
  readTag(name: string): string;
  status(): string;
  /** Resolves on the next simulated moment, so a loop of sensor reads lets time pass. */
  tick(): Promise<void>;
}

const MAX_METRES = 100;

const ok = (line: string): CommandOutput => ({ stdout: `${line}\n`, stderr: "", exitCode: 0 });
const fail = (line: string): CommandOutput => ({ stdout: "", stderr: `${line}\n`, exitCode: 1 });
/** A drive that ended early is a result, not a misuse: it goes to stdout, in order with the rest. */
const cutShort = (line: string): CommandOutput => ({ ...ok(line), exitCode: 1 });

interface DriveArgs {
  metres: number;
  steer: number;
  speed: number;
}

/** Parses the arguments of `drive`, or explains what is wrong with them. */
export function parseDrive(args: string[]): DriveArgs | string {
  const usage = "usage: drive <metres> [--steer <degrees>] [--speed <m/s>]";
  let metres: number | null = null;
  let steer = 0;
  let speed = DEFAULT_SPEED;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    const [, option, inline] = /^--(steer|speed)(?:=(.*))?$/.exec(arg) ?? [];
    const raw = option ? (inline ?? args[++i]) : arg;
    const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
    if (!Number.isFinite(value)) {
      return `drive: "${raw ?? ""}" is not a number\n${usage}`;
    }
    if (option === "steer") steer = value;
    else if (option === "speed") speed = value;
    else if (metres === null) metres = value;
    else return `drive: too many arguments\n${usage}`;
  }
  if (metres === null) return usage;
  if (metres === 0) return "drive: 0 metres is nothing to drive";
  if (Math.abs(metres) > MAX_METRES) return `drive: at most ${MAX_METRES} metres at a time`;
  if (Math.abs(steer) > MAX_STEER_DEGREES) {
    return `drive: --steer must be between ${-MAX_STEER_DEGREES} and ${MAX_STEER_DEGREES}`;
  }
  if (speed < 0.1 || speed > MAX_SPEED) {
    return `drive: --speed must be between 0.1 and ${MAX_SPEED} (use negative metres for reverse)`;
  }
  return { metres, steer, speed };
}

/** Parses the arguments of a sensor that can look to the side, or explains what is wrong. */
export function parseAngle(name: string, args: string[]): number | string {
  const usage = `usage: ${name} [--angle <degrees>]`;
  if (args.length === 0) return 0;
  const [, inline] = /^--angle(?:=(.*))?$/.exec(args[0] ?? "") ?? [null];
  const raw = inline ?? args[1];
  if (inline === null || args.length > (inline === undefined ? 2 : 1)) return usage;
  const angle = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  if (!Number.isFinite(angle)) return `${name}: "${raw ?? ""}" is not a number\n${usage}`;
  if (Math.abs(angle) > 180) return `${name}: --angle must be between -180 and 180`;
  return angle;
}

export type RobotCommand = (
  args: string[],
  host: CommandHost,
  signal?: AbortSignal,
) => Promise<CommandOutput>;

const drive: RobotCommand = async (args, host, signal) => {
  const parsed = parseDrive(args);
  if (typeof parsed === "string") return fail(parsed);
  const refusal = host.driveRefusal();
  if (refusal) return fail(`drive: ${refusal}`);
  if (signal?.aborted) return fail("drive: stopped");
  const { robot } = host;
  const stop = () => robot.stop();
  signal?.addEventListener("abort", stop, { once: true });
  const { end, distance, side } = await robot.driveBy(parsed.metres, parsed.steer, parsed.speed);
  signal?.removeEventListener("abort", stop);
  const driven = `${Math.abs(distance).toFixed(1)} m`;
  switch (end) {
    case "done":
      return ok(`drove ${distance.toFixed(1)} m`);
    case "bump":
      return cutShort(`drive: BUMP at the ${side} after ${driven}. The robot stopped.`);
    case "blocked":
      return cutShort(`drive: something is in the way, the robot cannot move (${driven} driven).`);
    case "stopped":
      return cutShort(`drive: stopped after ${driven}`);
  }
};

const aimed =
  (
    name: string,
    read: (host: CommandHost, angle: number) => string | Promise<string>,
  ): RobotCommand =>
  async (args, host) => {
    const angle = parseAngle(name, args);
    if (typeof angle === "string") return fail(angle);
    await host.tick();
    try {
      return ok(await read(host, angle));
    } catch (error) {
      return fail(`${name}: ${error instanceof Error ? error.message : "failed"}`);
    }
  };

const sensor =
  (read: (host: CommandHost) => CommandOutput): RobotCommand =>
  async (_args, host) => {
    await host.tick();
    return read(host);
  };

// `-0.00` would confuse a script that compares strings.
const metres = (value: number, digits: number) =>
  (Math.round(value * 100) / 100 + 0).toFixed(digits);

export const robotCommands: Record<string, RobotCommand> = {
  drive,
  gps: sensor(({ robot }) => ok(robot.position.map((v) => metres(v, 2)).join(","))),
  compass: sensor(({ robot }) => ok(String(Math.round(robot.heading) % 360))),
  distance: aimed("distance", (host, angle) => metres(host.measureDistance(angle), 2)),
  photo: aimed("photo", (host, angle) => host.takePhoto(angle)),
  status: sensor((host) => ok(host.status())),
  nfc: async (args, host) => {
    if (args[0] !== "read" || args.length > 1) return fail("usage: nfc read");
    await host.tick();
    const tag = host.robot.tagInRange;
    return tag === null ? fail("nfc: no tag in reach") : ok(host.readTag(tag));
  },
};
