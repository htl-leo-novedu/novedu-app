// The shell command `robot` with its subcommands, for the agent's shell and the student's
// terminal alike, and the same subcommands as tools for the model. Who may drive, and which
// codes the tags carry, is the host's business. `--help` and the tool definitions are all
// the agent gets to know about them, so a new subcommand needs no change in the system prompt.

import type { Point } from "../world";
import type { Beam, DriveResult, RobotPhysics } from "./robot";
import {
  CAMERA_DEGREES,
  CORNER_RADIUS,
  DEFAULT_SPEED,
  DISTANCE_RANGE,
  LIGHT_DEGREES,
  MAX_SPEED,
  MAX_STEER_DEGREES,
  TAG_RANGE,
} from "./robot";
import { clock } from "./world-clock";

export interface CommandOutput {
  stdout: string;
  stderr: string;
  exitCode: number;
}

export interface Photo {
  name: string;
  at: Point;
  /** Compass degrees. */
  direction: number;
}

/** What the activity decides about the robot and its site. */
export interface RobotKind {
  /** Whether the robot can turn on the spot; the command `turn` exists only then. */
  turnOnSpot: boolean;
  /** Whether it is dark on the site; the robot has a light and the command `light` only then. */
  night: boolean;
}

export interface CommandHost extends RobotKind {
  robot: RobotPhysics;
  /** Why this caller may not drive now, or null. */
  driveRefusal(): string | null;
  /** Called when a drive or turn is about to start. */
  beforeDrive?(): void;
  /** Why this caller may not switch the light now, or null. */
  lightRefusal?(): string | null;
  /** Measures the free metres in this direction and notes the reading. */
  measureDistance(angle: number): Beam;
  /** Takes a picture; null when the camera does not work. */
  takePhoto(angle: number): Promise<Photo | null>;
  /** Reads the tag and notes that it was read. */
  readTag(name: string): string;
  /** The running mission, or null. */
  mission(): { number: number; secondsLeft: number } | null;
  /** Puts the robot back to the base; answers why not, or null. Only the student can do it. */
  home?(): string | null;
  /** Waits in simulated time; 0 waits for the next moment. */
  sleep(seconds: number): Promise<void>;
}

/** What a subcommand answers: as text, and as the object behind `-o json`. */
interface Answer {
  text: string;
  data: Record<string, unknown>;
  /** A drive that ended early is an answer with exit code 1, not an error. */
  failed?: boolean;
}

interface Subcommand {
  /** What follows the name, as `--help` shows it. */
  usage: string;
  summary: string;
  /** What it does, for `--help` and for the tool alike. */
  about: string;
  /** What the exit code says; a tool has none. */
  exit?: string;
  /** The fields of the JSON answer. */
  json: string;
  /** The word after the name: a number the tool asks for (`or` a word instead), or a fixed one. */
  word?: { number: string; about: string; or?: string } | { fixed: string };
  /** Options that take a number, besides the ones every command has. */
  options?: Record<string, { unit: string; about: string }>;
  available?(host: RobotKind & Pick<CommandHost, "home">): boolean;
  /** What a caller hears who tries it although it is not available. */
  unavailable?: string;
  run(input: Input, host: CommandHost, signal?: AbortSignal): Promise<Answer>;
}

interface Input {
  words: string[];
  numbers: Record<string, number>;
}

/** A wrong use of the command, or something that cannot be done now. */
class CommandError extends Error {}

/** The agent sees only its latest pictures, each one costs as much as a page of text. */
export const MAX_PICTURES = 6;

const MAX_METRES = 100;

// `-0.00` would confuse a script that compares strings.
const rounded = (value: number) => Math.round(value * 100) / 100 + 0;
const metres = (value: number) => rounded(value).toFixed(2);
const heading = (robot: RobotPhysics) => Math.round(robot.heading) % 360;

export function photoCaption({ name, at, direction }: Photo) {
  return `${name}, taken at ${at.join(",")} looking to ${direction}`;
}

function toNumber(raw: string | undefined): number {
  const value = raw === undefined || raw.trim() === "" ? Number.NaN : Number(raw);
  if (!Number.isFinite(value)) throw new CommandError(`"${raw ?? ""}" is not a number`);
  return value;
}

function angleOf({ numbers }: Input): number {
  const angle = numbers.angle ?? 0;
  if (Math.abs(angle) > 360) throw new CommandError("--angle must be between -360 and 360");
  return angle;
}

const ANGLE = {
  angle: {
    unit: "degrees",
    about:
      "Direction relative to the heading: 90 is right, 180 behind, -90 or 270 left. Default 0. The robot itself does not move.",
  },
};

/** The number after `drive` or `turn`. */
function amountOf({ words }: Input, question: string): number {
  if (words.length === 0) throw new CommandError(question);
  return toNumber(words[0]);
}

/** Runs a movement to its end, or until the caller is stopped. */
async function move(
  host: CommandHost,
  signal: AbortSignal | undefined,
  start: (robot: RobotPhysics) => Promise<DriveResult>,
): Promise<DriveResult> {
  const refusal = host.driveRefusal();
  if (refusal) throw new CommandError(refusal);
  if (signal?.aborted) throw new CommandError("stopped");
  const { robot } = host;
  host.beforeDrive?.();
  const stop = () => robot.stop();
  signal?.addEventListener("abort", stop, { once: true });
  const result = await start(robot);
  signal?.removeEventListener("abort", stop);
  return result;
}

/** The answer of a movement: how it ended and how far it got. */
function moved(
  { end, side }: DriveResult,
  words: { done: string; amount: string; verb: string; past: string },
  data: Record<string, number>,
): Answer {
  const { done, amount, verb, past } = words;
  const text = {
    done,
    bump: `BUMP at the ${side} after ${amount}. The robot stopped.`,
    blocked: `Something is in the way, the robot cannot ${verb} (${amount} ${past}).`,
    stopped: `stopped after ${amount}`,
  }[end];
  return { text, data: { result: end, ...data, ...(side && { side }) }, failed: end !== "done" };
}

const MOVE_EXIT = "The exit code is 1 when the robot did not get to the end.";

const SUBCOMMANDS: Record<string, Subcommand> = {
  drive: {
    usage: "<metres> [--steer <degrees>] [--speed <m/s>]",
    summary: "Drive along a path of this length",
    about:
      "Drives along a path of this length and waits until it is done. Stops when the robot bumps into something.",
    exit: MOVE_EXIT,
    json: "result (done, bump, blocked or stopped), driven, side (of a bump)",
    word: { number: "metres", about: "Length of the path. Negative metres drive in reverse." },
    options: {
      steer: {
        unit: "degrees",
        about: `Turns the front wheels, ${-MAX_STEER_DEGREES} (left) to ${MAX_STEER_DEGREES} (right). Default 0.`,
      },
      speed: { unit: "m/s", about: `Up to ${MAX_SPEED}. Default ${DEFAULT_SPEED}.` },
    },
    async run(input, host, signal) {
      const { steer = 0, speed = DEFAULT_SPEED } = input.numbers;
      const target = amountOf(input, "how many metres?");
      if (Math.abs(target) > MAX_METRES) {
        throw new CommandError(`at most ${MAX_METRES} metres at a time`);
      }
      if (Math.abs(steer) > MAX_STEER_DEGREES) {
        throw new CommandError(
          `--steer must be between ${-MAX_STEER_DEGREES} and ${MAX_STEER_DEGREES}`,
        );
      }
      if (speed < 0.1 || speed > MAX_SPEED) {
        throw new CommandError(
          `--speed must be between 0.1 and ${MAX_SPEED} (use negative metres for reverse)`,
        );
      }
      const result = await move(host, signal, (robot) => robot.driveBy(target, steer, speed));
      const { distance } = result;
      const amount = `${Math.abs(distance).toFixed(1)} m`;
      const words = {
        done: `drove ${distance.toFixed(1)} m`,
        amount,
        verb: "move",
        past: "driven",
      };
      return moved(result, words, { driven: rounded(distance) });
    },
  },
  turn: {
    usage: "<degrees>",
    summary: "Turn on the spot",
    about: `Turns on the spot and waits until it is done. Stops when the robot bumps into something: its corners are ${CORNER_RADIUS.toFixed(1)} m away from the gps position.`,
    exit: MOVE_EXIT,
    json: "result (done, bump, blocked or stopped), turned, side (of a bump)",
    word: { number: "degrees", about: "How far, up to 360. Positive is right, negative left." },
    available: (host) => host.turnOnSpot,
    unavailable: "this robot cannot turn on the spot",
    async run(input, host, signal) {
      const target = amountOf(input, "how many degrees?");
      if (Math.abs(target) > 360) {
        throw new CommandError("the degrees must be between -360 and 360");
      }
      const result = await move(host, signal, (robot) => robot.turnBy(target));
      const turned = Math.round(result.distance) + 0;
      const amount = `${Math.abs(turned)} degrees`;
      const words = { done: `turned ${turned} degrees`, amount, verb: "turn", past: "turned" };
      return moved(result, words, { turned });
    },
  },
  gps: {
    usage: "",
    summary: "Print the position as x,y",
    about:
      "The position of the robot's centre as x,y in metres. The base is 0,0. x grows to the right on the map, y grows upwards.",
    json: "x, y",
    async run(_input, { robot }) {
      const [x, y] = robot.position;
      return { text: `${metres(x)},${metres(y)}`, data: { x: rounded(x), y: rounded(y) } };
    },
  },
  compass: {
    usage: "",
    summary: "Print the heading in degrees",
    about: "The heading in degrees: 0 is up on the map, 90 right, 180 down, 270 left.",
    json: "heading",
    async run(_input, { robot }) {
      return { text: String(heading(robot)), data: { heading: heading(robot) } };
    },
  },
  distance: {
    usage: "[--angle <degrees>]",
    summary: "Measure how far away the next obstacle is",
    about: `The free metres between the gps position and the next obstacle or wall. ${metres(DISTANCE_RANGE)} means that there is nothing within ${DISTANCE_RANGE} m.`,
    json: `distance, hit (false if there is nothing within ${DISTANCE_RANGE} m)`,
    options: ANGLE,
    async run(input, host) {
      const { distance, hit } = host.measureDistance(angleOf(input));
      return { text: metres(distance), data: { distance: rounded(distance), hit } };
    },
  },
  photo: {
    usage: "[--angle <degrees>]",
    summary: "Take a picture",
    about: `Takes a picture, ${CAMERA_DEGREES} degrees wide. The agent gets the picture when its command ends, and sees only its latest ${MAX_PICTURES} pictures.`,
    json: "name, x, y, direction",
    options: ANGLE,
    async run(input, host) {
      const photo = await host.takePhoto(angleOf(input));
      if (!photo) throw new CommandError("the camera does not work in this browser");
      const { name, at, direction } = photo;
      return { text: photoCaption(photo), data: { name, x: at[0], y: at[1], direction } };
    },
  },
  light: {
    usage: "<degrees|off>",
    summary: "Point the light, or switch it off",
    about: `Switches the light on and points it in a direction. The beam is ${LIGHT_DEGREES} degrees wide. It stays on and moves with the robot until it is switched off.`,
    json: "light (degrees, or null when it is off)",
    word: {
      number: "degrees",
      or: "off",
      about:
        "Direction relative to the heading: 0 is ahead, 90 right, 180 behind, -90 or 270 left. The word off switches the light off.",
    },
    available: (host) => host.night,
    unavailable: "this robot has no light",
    async run(input, host) {
      const light =
        input.words[0] === "off" ? null : amountOf(input, "how many degrees? Or the word off");
      if (light !== null && Math.abs(light) > 360) {
        throw new CommandError("the degrees must be between -360 and 360");
      }
      const refusal = host.lightRefusal?.();
      if (refusal) throw new CommandError(refusal);
      host.robot.light = light;
      const text = light === null ? "light off" : `light on, pointing to ${light} degrees`;
      return { text, data: { light } };
    },
  },
  nfc: {
    usage: "read",
    summary: "Read the NFC tag next to the robot",
    about: `Reads the code or text of an NFC tag within ${TAG_RANGE} m of the robot. An error if there is none.`,
    exit: "The exit code is then 1.",
    json: "code",
    word: { fixed: "read" },
    async run({ words }, host) {
      if (words[0] !== "read") throw new CommandError("the only action is read");
      const tag = host.robot.tagInRange;
      if (tag === null) throw new CommandError("no tag in reach");
      const code = host.readTag(tag);
      return { text: code, data: { code } };
    },
  },
  status: {
    usage: "",
    summary: "Print the time left and all sensors",
    about:
      "Everything at once: the mission with the time left, the position, the heading, the distance straight ahead and whether a tag is in reach.",
    json: "mission (its number, or null), secondsLeft, x, y, heading, distance, hit, tagInReach",
    async run(_input, host) {
      const { robot } = host;
      const mission = host.mission();
      const [x, y] = robot.position;
      const { distance, hit } = host.measureDistance(0);
      const tagInReach = robot.tagInRange !== null;
      return {
        text: `mission: ${mission ? `${mission.number}, ${clock(mission.secondsLeft)} minutes left` : "none"}
position: ${metres(x)},${metres(y)}
heading: ${heading(robot)}
distance ahead: ${metres(distance)}
tag in reach: ${tagInReach ? "yes" : "no"}`,
        data: {
          mission: mission?.number ?? null,
          secondsLeft: mission && Math.floor(mission.secondsLeft),
          x: rounded(x),
          y: rounded(y),
          heading: heading(robot),
          distance: rounded(distance),
          hit,
          tagInReach,
        },
      };
    },
  },
  home: {
    usage: "",
    summary: "Put the robot back to the base",
    about:
      "Puts the robot back to the base after a test drive. Only in your terminal, the agent cannot do that.",
    json: "result",
    available: (host) => host.home !== undefined,
    async run(_input, host) {
      const refusal = host.home?.();
      if (refusal) throw new CommandError(refusal);
      return { text: "The robot is back at the base.", data: { result: "done" } };
    },
  },
};

const AS_JSON = "--output-format=json";
const COMMON_OPTIONS = `  -o, --output-format <text|json>   Default text
  -h, --help                        Show the help`;

/** The subcommands that this caller has, with their names. */
const commandsOf = (host: RobotKind & Pick<CommandHost, "home">) =>
  Object.entries(SUBCOMMANDS).filter(([, command]) => command.available?.(host) ?? true);

function overview(commands: [string, Subcommand][]): string {
  const rows = commands.map(([name, { usage, summary }]) => {
    const [first] = usage.split(" [");
    return { call: first?.startsWith("[") ? name : `${name} ${first}`, summary };
  });
  const width = Math.max(...rows.map(({ call }) => call.length)) + 2;
  const lines = rows.map(({ call, summary }) => `  ${call.padEnd(width)}${summary}`);
  return `Drives the robot and reads its sensors.

Usage: robot <command> [options]

Commands:
${lines.join("\n")}

Options of every command:
${COMMON_OPTIONS}

"robot <command> --help" explains the options and the output.
`;
}

/** Breaks a text into lines for the terminal; further lines start below the first one. */
export function wrapped(text: string, first = "", width = 68): string {
  const indent = " ".repeat(first.length);
  const lines: string[] = [];
  let line = first;
  for (const word of text.split(" ")) {
    if (line.trim() !== "" && line !== first && line.length + 1 + word.length > width) {
      lines.push(line);
      line = indent;
    }
    line += line === first || line === indent ? word : ` ${word}`;
  }
  return [...lines, line].join("\n");
}

function details(name: string, { usage, about, exit, json, word, options }: Subcommand): string {
  const row = (left: string, text: string) => wrapped(text, `  ${left}`.padEnd(22));
  const rows = Object.entries(options ?? {}).map(([option, { unit, about }]) =>
    row(`--${option} <${unit}>`, about),
  );
  if (word && "number" in word)
    rows.unshift(row(`<${[word.number, word.or].filter(Boolean).join("|")}>`, word.about));
  return `${[
    `Usage: robot ${`${name} ${usage}`.trim()}`,
    wrapped(exit ? `${about} ${exit}` : about),
    rows.join("\n"),
    wrapped(json, "JSON: "),
    COMMON_OPTIONS,
  ]
    .filter(Boolean)
    .join("\n\n")}\n`;
}

/** A function the model can call, as its provider expects it. */
export interface ToolDefinition {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

const toolName = (name: string, { word }: Subcommand) =>
  word && "fixed" in word ? `${name}_${word.fixed}` : name;

const toolsOf = ({ turnOnSpot, night }: RobotKind) =>
  commandsOf({ turnOnSpot, night }).map(([name, command]) => ({
    name,
    command,
    tool: toolName(name, command),
  }));

/** The agent's subcommands as tools, described in the same words as in `--help`. */
export const robotTools = (kind: RobotKind): ToolDefinition[] =>
  toolsOf(kind).map(({ command, tool }) => {
    const { about, json, word, options = {} } = command;
    const number = word && "number" in word ? word : null;
    const parameter = (description: string, type = "number") => ({ type, description });
    return {
      type: "function",
      function: {
        name: tool,
        description: `${about} Returns JSON: ${json}.`,
        parameters: {
          type: "object",
          properties: {
            ...(number && { [number.number]: parameter(number.about, number.or && "string") }),
            ...Object.fromEntries(
              Object.entries(options).map(([option, { unit, about }]) => [
                option,
                parameter(`${about} In ${unit}.`),
              ]),
            ),
          },
          required: number ? [number.number] : [],
          additionalProperties: false,
        },
      },
    };
  });

/** Runs a tool call of the model: the same subcommand, always answering in JSON. */
export async function robotTool(
  name: string,
  args: Record<string, unknown>,
  host: CommandHost,
  signal?: AbortSignal,
): Promise<CommandOutput> {
  const tools = toolsOf(host);
  const found = tools.find(({ tool }) => tool === name);
  if (!found) {
    const names = tools.map(({ tool }) => tool).join(", ");
    const error = `there is no tool "${name}", only ${names}`;
    return { stdout: `${JSON.stringify({ error })}\n`, stderr: "", exitCode: 1 };
  }
  const { word } = found.command;
  const words = [found.name];
  const options: string[] = [];
  if (word && "fixed" in word) words.push(word.fixed);
  for (const [key, value] of Object.entries(args)) {
    // Some models fill in every parameter and mean "not given" with null.
    if (value === null || value === undefined) continue;
    if (word && "number" in word && key === word.number) words.push(String(value));
    else options.push(`--${key}=${value}`);
  }
  return robotCommand([...words, ...options, AS_JSON], host, signal);
}

/**
 * A call of the library (client.ts), answered as an object: a subcommand, or `sleep` or
 * `stop`, which only scripts have.
 */
export async function scriptCall(
  call: string[],
  host: CommandHost,
  signal?: AbortSignal,
): Promise<object> {
  const [name, argument] = call;
  if (name === "sleep") {
    const seconds = Number(argument);
    if (!Number.isFinite(seconds)) return { error: `"${argument}" is not a number` };
    await host.sleep(seconds);
    return {};
  }
  if (name === "stop") {
    const error = host.driveRefusal();
    if (error) return { error };
    host.robot.stop();
    return {};
  }
  return JSON.parse((await robotCommand([...call, AS_JSON], host, signal)).stdout) as object;
}

/** Splits the arguments; the options may stand before and after the subcommand. */
function parse(args: string[]) {
  const words: string[] = [];
  const options = new Map<string, string | undefined>();
  let help = false;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    // A negative number is a value, not an option.
    const [, long, short, inline] = /^(?:--([a-z][\w-]*)|-([a-z]))(?:=(.*))?$/i.exec(arg) ?? [];
    if (long === "help" || short === "h") help = true;
    else if (long ?? short) {
      const name = short === "o" ? "output-format" : (long ?? `-${short}`);
      options.set(name, inline ?? args[++i]);
    } else words.push(arg);
  }
  return { words, options, help };
}

/** The shell command `robot`. */
export async function robotCommand(
  args: string[],
  host: CommandHost,
  signal?: AbortSignal,
): Promise<CommandOutput> {
  const { words, options, help } = parse(args);
  const format = options.get("output-format");
  const json = format === "json";
  const show = (stdout: string): CommandOutput => ({ stdout, stderr: "", exitCode: 0 });
  // In JSON an error is an answer too, so that a script finds it where it reads.
  const fail = (path: string, message: string, hint = ""): CommandOutput =>
    json
      ? { stdout: `${JSON.stringify({ error: message })}\n`, stderr: "", exitCode: 1 }
      : { stdout: "", stderr: `${path}: ${message}${hint}\n`, exitCode: 1 };

  const asksHelp = help || words[0] === "help";
  if (words[0] === "help") words.shift();
  const [name, ...rest] = words;
  const commands = commandsOf(host);
  if (name === undefined) return show(overview(commands));
  const command = new Map(commands).get(name);
  if (!command) {
    const why = Object.hasOwn(SUBCOMMANDS, name) && SUBCOMMANDS[name]?.unavailable;
    return fail("robot", why || `unknown command "${name}"`, ', see "robot --help"');
  }
  if (asksHelp) return show(details(name, command));

  const hint = `\nusage: robot ${`${name} ${command.usage}`.trim()}`;
  const path = `robot ${name}`;
  if (options.has("output-format") && !json && format !== "text") {
    return fail(path, "--output-format must be text or json");
  }
  const numbers: Record<string, number> = {};
  try {
    for (const [option, raw] of options) {
      if (option === "output-format") continue;
      if (!command.options || !Object.hasOwn(command.options, option)) {
        return fail(path, `unknown option ${option.replace(/^(?!-)/, "--")}`, hint);
      }
      numbers[option] = toNumber(raw);
    }
    if (rest.length > (command.word ? 1 : 0)) {
      return fail(path, `unexpected "${rest.at(-1)}"`, hint);
    }
    // A loop of sensor reads has to let time pass; a movement takes time anyway.
    if (name !== "drive" && name !== "turn") await host.sleep(0);
    const { text, data, failed } = await command.run({ words: rest, numbers }, host, signal);
    const line = json ? JSON.stringify(data) : text;
    return { stdout: `${line}\n`, stderr: "", exitCode: failed ? 1 : 0 };
  } catch (error) {
    if (!(error instanceof CommandError)) throw error;
    return fail(path, error.message);
  }
}
