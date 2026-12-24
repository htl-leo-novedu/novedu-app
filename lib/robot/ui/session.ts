// One student's robot: the simulated world, the disk with its two shells, the agent's
// loop and the mission rules. Lives outside React; components subscribe to it. Files,
// chat and the last path are kept in the browser (localStorage), nothing on the server.

import RAPIER from "@dimforge/rapier3d-compat";
import { Bash, defineCommand } from "just-bash/browser";
import {
  type CommandHost,
  MAX_PICTURES,
  type Photo,
  photoCaption,
  robotCommand,
  robotTool,
  robotTools,
} from "@/robot-package/src/core/commands";
import { type Beam, RobotPhysics, STEP_SECONDS } from "@/robot-package/src/core/robot";
import { ROBOT_DTS } from "@/robot-package/src/on-robot.generated";
import {
  BASE_HALF_SIZE,
  MISSION_FILE,
  type Point,
  ROBOT_ACCESS,
  type RobotAccess,
  type RobotPublic,
} from "../activity/schema";
import {
  COMMAND_LIMIT,
  MAX_COMMAND_SECONDS,
  NODE_LIMIT,
  ROBOT_DTS_PATH,
  robotFacts,
} from "../core/command-docs";
import { checkGoals, type GoalResult, randomTagCode } from "../core/goal";
import type { RobotStepResult } from "../server/actions";
import {
  conversationChars,
  MAX_AGENTS_MD_CHARS,
  MAX_COMMAND_OUTPUT_CHARS,
  MAX_CONVERSATION_CHARS,
  type RobotCall,
  type RobotMessage,
  type RobotStepInput,
} from "../server/messages";
import type { Camera } from "./camera";
import { DISK_BYTES, Disk, HOME } from "./disk";
import { fixShell } from "./shell-fixes";

export type EventIcon = "bump" | "clock" | "tag" | "info";

export type ChatItem = { id: number; at?: number } & (
  | { kind: "student" | "agent" | "blocked" | "error"; text: string }
  | { kind: "mission"; text: string; mission: number }
  /** A command in the shell, or a tool call written like `drive(metres: 2)`. */
  | { kind: "command"; command: string; tool?: boolean; output?: string; failed?: boolean }
  | { kind: "event"; icon: EventIcon; text: string }
  /** The picture itself is in `RobotSession.pictures`. */
  | { kind: "photo"; name: string; caption: string; by: "agent" | "student" }
  /** Here the agent forgot everything but its files. */
  | { kind: "fresh"; why: "full" | "mission" }
  | {
      kind: "result";
      mission: number;
      passed: boolean;
      reason: string;
      seconds: number;
      goals: GoalResult[];
    }
);
type NewItem = ChatItem extends infer T
  ? T extends ChatItem
    ? Omit<T, "id" | "at">
    : never
  : never;

interface Mission {
  number: number;
  text: string;
  seconds: number;
  codes: Record<string, string>;
  hasLeft: boolean;
  /** Simulated seconds of the last movement, for the wake-up of an idle robot. */
  movedAt: number;
  abort: AbortController;
}

interface Saved {
  version: 1;
  files: Record<string, string>;
  items: ChatItem[];
  messages: RobotMessage[];
  missions: number;
  path: Point[];
  readings?: Point[];
  pictures?: Record<string, string>;
  photos?: number;
  running: string | null;
}

/** A file open in the terminal's editor. */
export interface OpenEditor {
  path: string;
  content: string;
  readOnly: boolean;
  /** Answers null, or why the file was not saved. */
  save: (content: string) => Promise<string | null>;
  close: () => void;
}

/** Short, so that a script goes on without a gap after each `drive`, at any speed. */
const CLOCK_MS = 8;
const FRAME_MS = 33;
/** How much faster than real time the world can run. */
export const SPEEDS = [1, 2, 3, 4];
const IDLE_WAKE_SECONDS = 20;
const TIME_MARK_SECONDS = 120;
const MAX_ITEMS = 400;
const MAX_READINGS = 2_000;
/** Metres; a reading this close to an earlier one adds nothing to the map. */
const READING_GAP = 0.15;
const BEAM_SECONDS = 0.6;
const LOOK_SECONDS = 1.5;
/** What the chat keeps; the browser's storage holds about 5 MB, a picture up to 0.1. */
const KEPT_PICTURES = 20;
/** just-bash collects two outputs; in one, errors stand where they happened. */
const ONE_STREAM = "exec 2>&1\n";
const LOCKED = "read-only until the robot is back at the base";

export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

const minutes = (seconds: number) =>
  seconds === 60 ? "1 minute" : `${Math.round((seconds / 60) * 10) / 10} minutes`;

export class RobotSession {
  readonly activity: RobotPublic;
  readonly disk = new Disk();
  readonly robot: RobotPhysics;
  /** The student's shell; the terminal adds its own commands. */
  readonly terminal: Bash;
  private readonly agent: Bash;
  /** Ends a script of the agent early enough that its output survives. */
  private commandLimit: AbortSignal | undefined;
  /** The robot as the agent's tool calls reach it. */
  private readonly agentHost: CommandHost;

  items: ChatItem[] = [];
  messages: RobotMessage[] = [];
  mission: Mission | null = null;
  missions = 0;
  /** The agent is thinking or running commands. */
  busy = false;
  thinking = false;
  editor: OpenEditor | null = null;
  path: Point[] = [];
  /** Tags read on the path that the map shows. */
  readTags = new Set<string>();
  /**
   * Where the distance sensor hit something. The map does not show the obstacles, so
   * these stay over missions and test drives until the student clears them.
   */
  readings: Point[] = [];
  /** The latest look of the distance sensor, drawn for a moment. */
  beam: (Beam & { until: number }) | null = null;
  /** Where the camera looked for the latest picture, drawn for a moment. */
  look: { from: Point; direction: number; until: number } | null = null;
  /** The latest pictures by name, as data URLs. */
  pictures: Record<string, string> = {};
  /** The drive a command in the terminal is busy with, or null. */
  terminalDrive: string | null = null;
  /** One of SPEEDS; holds for missions and test drives. */
  speed = 1;
  /** The path is a test drive from the terminal, not a mission. */
  testDrive = false;

  private readonly step: (input: RobotStepInput) => Promise<RobotStepResult>;
  private readonly code: string;
  private readonly storageKey: string;
  private readonly listeners = new Set<() => void>();
  private readonly frameListeners = new Set<() => void>();
  private version = 0;
  private frame = 0;
  private nextId = 1;
  private timer: ReturnType<typeof setInterval> | null = null;
  private lastTick = 0;
  private lastFrame = 0;
  private owed = 0;
  private simulated = 0;
  private sleepers: { until: number; wake: () => void }[] = [];
  /** Counts up whenever a running loop of the agent has to give up. */
  private turn = 0;
  private openCalls: RobotCall[] = [];
  private pendingEvents: string[] = [];
  /** Pictures of the running step; the agent gets them after the outputs of its commands. */
  private pendingPhotos: RobotMessage[] = [];
  private photos = 0;
  /** The world stands still for a picture: a slow computer must not cost mission time. */
  private exposing = false;
  private camera: Promise<Pick<Camera, "shoot">> | null = null;
  private wakeAgent: (() => void) | null = null;
  private tagSeen: string | null = null;
  private testCodes: Record<string, string> = {};
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  static async open(options: {
    activity: RobotPublic;
    code: string;
    storageKey: string;
    step: (input: RobotStepInput) => Promise<RobotStepResult>;
  }): Promise<RobotSession> {
    await RAPIER.init();
    const session = new RobotSession(options);
    await session.load();
    return session;
  }

  private constructor({
    activity,
    code,
    storageKey,
    step,
  }: Parameters<typeof RobotSession.open>[0]) {
    this.activity = activity;
    this.code = code;
    this.storageKey = storageKey;
    this.step = step;
    this.robot = new RobotPhysics(RAPIER, activity.world);
    this.robot.onBump = (side) => {
      if (this.mission) this.sense("bump", `Bump at the ${side}`);
    };
    this.disk.onChange = () => this.changed();
    for (const name of Object.keys(activity.world.tags)) {
      this.testCodes[name] = `TEST-${name}`;
    }

    const shell = (
      by: "agent" | "student",
      host: Pick<CommandHost, "driveRefusal" | "home">,
      locked: () => string | null,
      hasCommand: boolean,
      onRun?: (command: string) => void,
    ) => {
      const full: CommandHost = {
        ...host,
        robot: this.robot,
        turnOnSpot: activity.turnOnSpot,
        tick: () => this.sleep(0),
        mission: () =>
          this.mission && { number: this.mission.number, secondsLeft: this.secondsLeft },
        readTag: (name) => this.readTag(name),
        measureDistance: (angle) => this.measureDistance(angle),
        takePhoto: (angle) => this.takePhoto(angle, by),
      };
      const bash = new Bash({
        fs: this.disk.view(locked),
        cwd: HOME,
        env: { HOME, USER: "robot", SHELL: "/bin/bash", TERM: "xterm-256color" },
        defenseInDepth: false,
        sleep: (ms) => this.sleep(ms / 1000),
        executionLimits: { maxCommandCount: 20_000, maxLoopIterations: 20_000 },
        customCommands: hasCommand
          ? [
              defineCommand("robot", (args, ctx) => {
                onRun?.(["robot", ...args].join(" "));
                return robotCommand(args, full, ctx.signal);
              }),
            ]
          : [],
      });
      if (activity.access.includes("node")) {
        bash.registerCommand(
          defineCommand("node", async (args, ctx) => {
            // The engine loads with the first script.
            const { runNode } = await import("./node");
            return runNode(args, ctx, {
              now: () => this.simulated,
              sleep: (seconds) => this.sleep(seconds),
              limit: by === "agent" ? this.commandLimit : undefined,
              call: async (command, signal) => {
                if (command[0] === "stop") {
                  this.robot.stop();
                  return {};
                }
                onRun?.(["robot", ...command].join(" "));
                const json = [...command, "--output-format=json"];
                return JSON.parse((await robotCommand(json, full, signal)).stdout) as object;
              },
            });
          }),
        );
      }
      fixShell(bash);
      return { bash, host: full };
    };
    const agent = shell(
      "agent",
      { driveRefusal: () => (this.mission ? null : "you can drive only on a mission") },
      () => null,
      activity.access.includes("cli"),
    );
    this.agent = agent.bash;
    this.agentHost = agent.host;
    const { bash: terminal } = shell(
      "student",
      {
        driveRefusal: () => {
          if (this.mission) return "the agent is driving, wait until the robot is back";
          this.startTestDrive();
          return null;
        },
        home: () => {
          if (this.mission) return "the robot is on a mission";
          this.robot.home();
          this.testDrive = false;
          this.clearPath();
          return null;
        },
      },
      () => (this.mission ? LOCKED : null),
      // Students can always try the robot, whatever their agent may use.
      true,
      (command) => {
        if (!/^robot (drive|turn)\b/.test(command) || command === this.terminalDrive) return;
        this.terminalDrive = command;
        this.changed();
      },
    );
    this.terminal = terminal;
    this.terminal.registerCommand(
      defineCommand("restore", async () => {
        if (this.mission) return { stdout: "", stderr: `restore: ${LOCKED}\n`, exitCode: 1 };
        await this.disk.fill(activity.files);
        const names = Object.keys(activity.files).join(", ") || "none";
        return { stdout: `Back to their first version: ${names}\n`, stderr: "", exitCode: 0 };
      }),
    );
    this.terminal.registerCommand(
      defineCommand("robot-help", async () => ({
        stdout: help(activity),
        stderr: "",
        exitCode: 0,
      })),
    );
    if (activity.access.includes("tools")) {
      this.terminal.registerCommand(
        defineCommand("tools", async () => ({
          stdout: `${JSON.stringify(robotTools(activity.turnOnSpot), null, 2)}\n`,
          stderr: "",
          exitCode: 0,
        })),
      );
    }
  }

  /** Runs a line of the student's terminal. */
  runInTerminal: Bash["exec"] = async (line, options) => {
    // `help` is a builtin of the shell that no command can replace.
    const command = line.replace(/^\s*help(?=\s*(?:[|>;]|$))/, "robot-help");
    try {
      return await this.terminal.exec(ONE_STREAM + command, options);
    } finally {
      if (this.terminalDrive !== null) {
        this.terminalDrive = null;
        this.changed();
      }
    }
  };

  // ---- subscriptions ---------------------------------------------------------------

  /** Chat, files and mission state. */
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  getVersion = () => this.version;
  /** The moving parts: the robot, its path and the clock. */
  subscribeFrame = (listener: () => void) => {
    this.frameListeners.add(listener);
    return () => this.frameListeners.delete(listener);
  };
  getFrame = () => this.frame;

  private changed() {
    this.version++;
    for (const listener of this.listeners) listener();
    this.saveTimer ??= setTimeout(() => {
      this.saveTimer = null;
      void this.save();
    }, 500);
  }

  // ---- time ------------------------------------------------------------------------

  /** Starts the world's clock; the returned function stops it. */
  run() {
    this.lastTick = performance.now();
    this.timer = setInterval(() => this.advance(), CLOCK_MS);
    const saveNow = () => void this.save();
    window.addEventListener("pagehide", saveNow);
    return () => {
      if (this.timer) clearInterval(this.timer);
      window.removeEventListener("pagehide", saveNow);
      saveNow();
    };
  }

  private advance() {
    const now = performance.now();
    // A hidden tab gets few ticks; it catches up, at most two minutes at once.
    // While the agent thinks, time runs normally at every speed. Its thinking would
    // otherwise use up more of the mission, and a faster mission would be a harder one.
    const speed = this.exposing ? 0 : this.thinking ? 1 : this.speed;
    this.owed = Math.min(120, this.owed + ((now - this.lastTick) / 1000) * speed);
    this.lastTick = now;
    while (this.owed >= STEP_SECONDS) {
      this.owed -= STEP_SECONDS;
      this.stepWorld();
    }
    if (now - this.lastFrame < FRAME_MS) return;
    this.lastFrame = now;
    this.frame++;
    for (const listener of this.frameListeners) listener();
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.changed();
  }

  private stepWorld() {
    const { robot, mission } = this;
    robot.step();
    this.simulated += STEP_SECONDS;
    const due = this.sleepers.filter((sleeper) => sleeper.until <= this.simulated);
    if (due.length > 0) {
      this.sleepers = this.sleepers.filter((sleeper) => sleeper.until > this.simulated);
      for (const sleeper of due) sleeper.wake();
    }
    if (this.beam && this.beam.until < this.simulated) this.beam = null;
    if (this.look && this.look.until < this.simulated) this.look = null;
    const at = robot.position;
    const last = this.path.at(-1);
    if (!last || Math.hypot(at[0] - last[0], at[1] - last[1]) > 0.2) {
      if (mission || this.testDrive) this.path.push([round(at[0]), round(at[1])]);
    }
    if (!mission) return;

    const before = mission.seconds;
    mission.seconds += STEP_SECONDS;
    if (robot.driving) mission.movedAt = mission.seconds;
    if (!this.atBase) mission.hasLeft = true;
    const total = this.missionSeconds;
    if (mission.seconds >= total) {
      void this.endMission("The time is up.");
      return;
    }
    const passed = (mark: number) => before < mark && mission.seconds >= mark;
    if (passed(total - 60)) this.sense("clock", "1 minute left");
    else if (
      Math.floor(before / TIME_MARK_SECONDS) < Math.floor(mission.seconds / TIME_MARK_SECONDS)
    ) {
      const gone = Math.floor(mission.seconds / TIME_MARK_SECONDS) * TIME_MARK_SECONDS;
      if (total - gone > 60)
        this.sense("clock", `${minutes(gone)} have passed, ${minutes(total - gone)} left`);
    }
    const tag = robot.tagInRange;
    if (tag !== this.tagSeen) {
      this.tagSeen = tag;
      if (tag !== null) this.sense("tag", "An NFC tag is in reach");
    }
  }

  /** Waits in simulated time; 0 waits for the next step of the world. */
  private sleep(seconds: number): Promise<void> {
    return new Promise((wake) => {
      this.sleepers.push({ until: this.simulated + seconds, wake });
    });
  }

  // ---- the world as the screen shows it ---------------------------------------------

  get missionSeconds() {
    return this.activity.missionMinutes * 60;
  }
  get secondsLeft() {
    return this.missionSeconds - (this.mission?.seconds ?? 0);
  }
  get atBase() {
    const [x, y] = this.robot.position;
    return Math.abs(x) <= BASE_HALF_SIZE && Math.abs(y) <= BASE_HALF_SIZE;
  }
  /** Share of the conversation limit in use, 0 to 1. */
  get conversation() {
    return Math.min(1, conversationChars(this.messages) / MAX_CONVERSATION_CHARS);
  }

  private measureDistance(angle: number): Beam {
    const beam = this.robot.measure(angle);
    this.beam = { ...beam, until: this.simulated + BEAM_SECONDS };
    const at: Point = [round(beam.to[0]), round(beam.to[1])];
    const known = ([x, y]: Point) => Math.hypot(x - at[0], y - at[1]) < READING_GAP;
    if (beam.hit && !this.readings.some(known)) {
      this.readings = [...this.readings, at].slice(-MAX_READINGS);
      this.changed();
    }
    return beam;
  }

  /** Takes a picture for the chat, and for the agent when it is the one who asked. */
  private async takePhoto(angle: number, by: "agent" | "student"): Promise<Photo | null> {
    this.camera ??= import("./camera").then(({ Camera }) => new Camera(this.activity.world));
    const at: Point = [0, 0];
    let direction = 0;
    let image: string;
    this.exposing = true;
    try {
      const camera = await this.camera;
      const { position, heading } = this.robot;
      at[0] = round(position[0]);
      at[1] = round(position[1]);
      direction = Math.round(heading + angle + 360) % 360;
      image = camera.shoot(position, heading + angle);
    } catch (error) {
      console.error("robot: no picture", error);
      this.camera = null;
      return null;
    } finally {
      this.exposing = false;
      this.lastTick = performance.now();
    }
    const name = `photo-${++this.photos}`;
    const kept = Object.entries(this.pictures).slice(1 - KEPT_PICTURES);
    this.pictures = { ...Object.fromEntries(kept), [name]: image };
    this.look = { from: at, direction, until: this.simulated + LOOK_SECONDS };
    const photo = { name, at, direction };
    this.add({ kind: "photo", name, caption: photoCaption(photo), by });
    if (by === "agent") this.pendingPhotos.push({ role: "photo", ...photo });
    return photo;
  }

  clearReadings() {
    this.readings = [];
    this.changed();
  }

  private readTag(name: string): string {
    this.readTags.add(name);
    this.changed();
    return (this.mission?.codes ?? this.testCodes)[name] ?? "";
  }

  private clearPath() {
    this.path = [];
    this.readTags = new Set();
    this.changed();
  }

  private startTestDrive() {
    if (this.testDrive) return;
    this.testDrive = true;
    this.robot.home();
    this.clearPath();
  }

  // ---- chat ------------------------------------------------------------------------

  private add(item: NewItem): number {
    const id = this.nextId++;
    const at = this.mission ? this.mission.seconds : undefined;
    this.items = [...this.items, { ...item, id, at } as ChatItem].slice(-MAX_ITEMS);
    this.changed();
    return id;
  }

  /** A sensor message: shown at once, and told to the agent at the next opportunity. */
  private sense(icon: EventIcon, text: string) {
    if (!this.mission) return;
    this.add({ kind: "event", icon, text });
    this.pendingEvents.push(`[sensor] ${clock(this.mission.seconds)} ${text}`);
    this.wakeAgent?.();
  }

  private takeEvents(): string {
    return this.pendingEvents.splice(0).join("\n");
  }

  /** A message of the student at the base. */
  async send(text: string) {
    if (this.busy || this.mission) return;
    this.add({ kind: "student", text });
    await this.converse(text);
  }

  /** Stops the agent's work at the base. */
  stopAgent() {
    if (this.mission || !this.busy) return;
    this.breakOff("The student stopped you.");
    this.changed();
  }

  /** Ends a running loop and leaves a conversation the model can continue. */
  private breakOff(note: string) {
    this.turn++;
    this.atBaseAbort?.abort();
    this.atBaseAbort = null;
    for (const call of this.openCalls.splice(0)) {
      this.messages.push({ role: "output", id: call.id, text: "(stopped)" });
    }
    this.messages.push(...this.pendingPhotos.splice(0));
    this.messages.push({ role: "user", text: `[${note}]` });
    this.items = this.items.map((item) =>
      item.kind === "command" && item.output === undefined
        ? { ...item, output: "(stopped)", failed: true }
        : item,
    );
    this.busy = false;
    this.thinking = false;
    this.wakeAgent = null;
  }
  private atBaseAbort: AbortController | null = null;

  // ---- missions --------------------------------------------------------------------

  async startMission(text: string) {
    if (this.busy || this.mission) return;
    this.missions++;
    this.robot.home();
    this.testDrive = false;
    this.clearPath();
    this.pendingEvents = [];
    this.tagSeen = this.robot.tagInRange;
    const codes = Object.fromEntries(
      Object.keys(this.activity.world.tags).map((name) => [name, randomTagCode()]),
    );
    const mission: Mission = {
      number: this.missions,
      text,
      seconds: 0,
      codes,
      hasLeft: false,
      movedAt: 0,
      abort: new AbortController(),
    };
    this.mission = mission;
    // Every mission starts from the prompt and the files alone, so it can be repeated.
    if (this.messages.length > 0) this.add({ kind: "fresh", why: "mission" });
    this.messages = [];
    this.add({ kind: "mission", text, mission: mission.number });
    await this.converse(this.missionStart(mission));
  }

  private missionStart(mission: Mission): string {
    return `[Mission ${mission.number} starts. You are at the base, 0,0, heading 0. Time: ${clock(this.missionSeconds)} minutes. The student's instructions:]\n${mission.text}`;
  }

  cancelMission() {
    if (this.mission) void this.endMission("You cancelled the mission.");
  }

  /** Ends the mission; without a `failure` the files are checked. Files always stay. */
  private async endMission(failure: string | null) {
    const { mission } = this;
    if (!mission) return;
    const goals = failure
      ? []
      : await checkGoals(this.activity.goal, mission.codes, (path) => this.disk.read(path));
    if (this.mission !== mission) return;
    const passed = failure === null && goals.every((goal) => goal.passed);
    const reason =
      failure ??
      (passed ? "Mission accomplished." : "The robot came back, but the goal is not reached.");
    this.add({
      kind: "result",
      mission: mission.number,
      passed,
      reason,
      seconds: mission.seconds,
      goals,
    });
    mission.abort.abort();
    this.mission = null;
    for (const sleeper of this.sleepers.splice(0)) sleeper.wake();
    const checks = goals.map((goal) => ` ${goal.label}: ${goal.passed ? "yes" : goal.detail}`);
    this.breakOff(
      `Mission ${mission.number} ended after ${clock(mission.seconds)}: ${passed ? "success" : "failed"}. ${failure ?? ""}${checks.join("")} You are at the base again.`,
    );
    // The map keeps the path up to where the robot stopped.
    this.robot.home();
    this.changed();
  }

  // ---- the agent -------------------------------------------------------------------

  /** Runs the agent from a new message until its turn (at the base) or the mission ends. */
  private async converse(text: string) {
    const turn = ++this.turn;
    this.busy = true;
    const abort = this.mission?.abort ?? new AbortController();
    if (!this.mission) this.atBaseAbort = abort;
    const { signal } = abort;
    this.messages.push({ role: "user", text });
    this.changed();
    let failures = 0;
    while (turn === this.turn) {
      this.makeRoom(text);
      this.thinking = true;
      this.changed();
      const answer = await this.ask();
      if (turn !== this.turn) return;
      this.thinking = false;

      if (!answer.ok) {
        const final = answer.reason !== "failed" || ++failures > 2;
        if (!final) {
          await this.sleep(2);
          continue;
        }
        this.add({ kind: answer.reason === "blocked" ? "blocked" : "error", text: answer.message });
        if (answer.reason === "blocked") this.messages.pop();
        if (this.mission) void this.endMission("The agent could not work.");
        else this.finishTurn();
        return;
      }

      failures = 0;
      this.messages.push({ role: "agent", text: answer.text, calls: answer.calls });
      if (answer.text.trim()) this.add({ kind: "agent", text: answer.text });
      this.openCalls = [...answer.calls];
      for (const call of answer.calls) {
        const output = await this.execute(call, signal, turn);
        if (output === null) return;
        this.openCalls.shift();
        this.messages.push({ role: "output", id: call.id, text: output });
        this.changed();
      }
      this.messages.push(...this.pendingPhotos.splice(0));
      if (answer.calls.length > 0) continue;

      if (!this.mission) {
        this.finishTurn();
        return;
      }
      if (this.atBase && this.mission.hasLeft) {
        void this.endMission(null);
        return;
      }
      const events = await this.waitForEvent(turn);
      if (events === null) return;
      this.messages.push({ role: "user", text: events });
      this.changed();
    }
  }

  private finishTurn() {
    this.busy = false;
    this.thinking = false;
    this.changed();
  }

  private async ask(): Promise<RobotStepResult> {
    const agentsMd = ((await this.disk.read("AGENTS.md")) ?? "").slice(0, MAX_AGENTS_MD_CHARS);
    try {
      const visible = new Set(
        this.messages.flatMap((m) => (m.role === "photo" ? [m.name] : [])).slice(-MAX_PICTURES),
      );
      const messages = this.messages.map((message) =>
        message.role === "photo" && visible.has(message.name)
          ? { ...message, image: this.pictures[message.name] }
          : message,
      );
      return await this.step({ code: this.code, agentsMd, messages });
    } catch {
      return { ok: false, reason: "failed", message: "Novedu cannot be reached." };
    }
  }

  /** Runs one call of the agent; null when the turn ended in the meantime. */
  private async execute(call: RobotCall, signal: AbortSignal, turn: number) {
    const id = this.add({
      kind: "command",
      ...("tool" in call ? { command: written(call), tool: true } : { command: call.command }),
    });
    let output: string;
    let failed = false;
    // A script that loops forever must not keep the agent from its sensor messages.
    const limit = new AbortController();
    let running = true;
    const early = new AbortController();
    this.commandLimit = early.signal;
    void this.sleep(MAX_COMMAND_SECONDS)
      .then(() => {
        early.abort();
        return this.sleep(1);
      })
      .then(() => running && limit.abort());
    const ends = AbortSignal.any([signal, limit.signal]);
    try {
      const result =
        "tool" in call
          ? await this.callTool(call.tool, call.args, ends)
          : await this.agent.exec(ONE_STREAM + call.command, { cwd: HOME, signal: ends });
      failed = result.exitCode !== 0;
      const exitCode = failed && !("tool" in call) ? exitCodeLine(result.exitCode) : "";
      output = [result.stdout, result.stderr, exitCode]
        .map((part) => part.trimEnd())
        .filter(Boolean)
        .join("\n");
    } catch (error) {
      failed = true;
      output = error instanceof Error ? error.message : "The command failed.";
    }
    running = false;
    if (limit.signal.aborted) {
      failed = true;
      output = `(stopped after ${MAX_COMMAND_SECONDS / 60} minutes, its output is lost)`;
    }
    if (turn !== this.turn) return null;
    if (output.length > MAX_COMMAND_OUTPUT_CHARS) {
      output = `${output.slice(0, MAX_COMMAND_OUTPUT_CHARS)}\n(cut off after ${MAX_COMMAND_OUTPUT_CHARS} characters)`;
    }
    this.items = this.items.map((item) =>
      item.id === id && item.kind === "command" ? { ...item, output, failed } : item,
    );
    const events = this.takeEvents();
    return [output || "(no output)", events].filter(Boolean).join("\n");
  }

  private callTool(name: string, args: Record<string, unknown>, signal: AbortSignal) {
    // The server offers no such tool then; this is for a model that tries it anyway.
    return this.activity.access.includes("tools")
      ? robotTool(name, args, this.agentHost, signal)
      : Promise.resolve({
          stdout: `{"error":"there is no tool ${name}"}`,
          stderr: "",
          exitCode: 1,
        });
  }

  /** The agent sleeps away from the base (or before leaving it) until something happens. */
  private async waitForEvent(turn: number): Promise<string | null> {
    this.changed();
    const start = this.simulated;
    while (turn === this.turn && this.pendingEvents.length === 0) {
      if (this.simulated - start >= IDLE_WAKE_SECONDS) {
        this.sense("info", `The robot has not moved for ${IDLE_WAKE_SECONDS} seconds`);
        if (this.atBase && this.mission && !this.mission.hasLeft) {
          this.pendingEvents.push("You are still at the base. The mission is not over.");
        }
        break;
      }
      await this.sleep(0.5);
    }
    return turn === this.turn ? this.takeEvents() : null;
  }

  /** A full conversation is replaced by a new one that knows only the mission and the files. */
  private makeRoom(text: string) {
    if (conversationChars(this.messages) < MAX_CONVERSATION_CHARS) return;
    this.add({ kind: "fresh", why: "full" });
    const start = this.mission
      ? `${this.missionStart(this.mission)}\n[This is a new conversation, the old one was full. The mission is running, ${clock(this.secondsLeft)} minutes are left. You know only what is in your files.]`
      : text;
    this.messages = [{ role: "user", text: start }];
  }

  /** Forgets the conversation; the files stay. */
  newConversation() {
    if (this.busy || this.mission) return;
    this.messages = [];
    this.items = [];
    this.pictures = {};
    this.changed();
  }

  // ---- files and storage -----------------------------------------------------------

  /** Opens the editor in the terminal and resolves when it is closed. */
  edit(path: string, content: string, save: (content: string) => Promise<void>): Promise<void> {
    return new Promise((resolve) => {
      this.editor = {
        path: path.startsWith(`${HOME}/`) ? path.slice(HOME.length + 1) : path,
        content,
        readOnly: this.mission !== null || path === `${HOME}/${MISSION_FILE}`,
        save: async (text) => {
          try {
            await save(text);
            return null;
          } catch (error) {
            return error instanceof Error ? error.message : "The file could not be saved.";
          }
        },
        close: () => {
          this.editor = null;
          this.changed();
          resolve();
        },
      };
      this.changed();
    });
  }

  /** Puts uploaded text files into the home directory; answers what went wrong, or null. */
  async upload(files: File[]): Promise<string | null> {
    if (this.mission) return "Files can be uploaded when the robot is back at the base.";
    const view = this.disk.view(() => null);
    for (const file of files) {
      const name = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
      if (file.size > DISK_BYTES) return `${file.name} is larger than the robot's disk.`;
      const text = await file.text();
      if (text.includes("\u0000") || text.includes("\ufffd"))
        return `${file.name} is not a text file.`;
      try {
        // Bash scripts with Windows line endings do not run.
        await view.writeFile(`${HOME}/${name}`, text.replace(/\r\n/g, "\n"));
      } catch (error) {
        return error instanceof Error ? error.message : `${file.name} could not be saved.`;
      }
    }
    return null;
  }

  private async fillDisk(files: Record<string, string>) {
    if (this.activity.access.includes("node")) {
      await this.disk.raw.mkdir(dirname(ROBOT_DTS_PATH), { recursive: true });
      await this.disk.raw.writeFile(ROBOT_DTS_PATH, ROBOT_DTS);
    }
    return this.disk.fill({
      ...files,
      [MISSION_FILE]: `# ${this.activity.title}\n\n${this.activity.mission.trimEnd()}\n`,
    });
  }

  /** Files that are not part of the activity; a reset deletes them. */
  async newFiles(): Promise<string[]> {
    return Object.keys(await this.disk.files()).filter(
      (path) => !Object.hasOwn(this.activity.files, path),
    );
  }

  /** Puts the disk back to its first state; answers why it did not, or null. */
  async resetFiles(): Promise<string | null> {
    if (this.mission || this.busy) return "Wait until the agent is done, then try again.";
    // An open editor would write its old file again.
    this.editor?.close();
    await this.disk.empty();
    await this.fillDisk(this.activity.files);
    return null;
  }

  private async load() {
    let saved: Saved | null = null;
    try {
      const raw = JSON.parse(localStorage.getItem(this.storageKey) ?? "null") as Saved | null;
      if (raw?.version === 1) saved = raw;
    } catch {
      // Unreadable or blocked storage: the student starts with the original files.
    }
    await this.fillDisk(saved?.files ?? this.activity.files);
    if (!saved) return;
    this.items = saved.items;
    this.messages = saved.messages;
    this.missions = saved.missions;
    this.path = saved.path;
    this.readings = saved.readings ?? [];
    this.pictures = saved.pictures ?? {};
    this.photos = saved.photos ?? 0;
    this.nextId = Math.max(0, ...saved.items.map((item) => item.id)) + 1;
    const cut = this.messages.findLastIndex((message) => message.role === "agent");
    const last = this.messages[cut];
    // A reload in the middle of a command leaves calls without an answer.
    if (last?.role === "agent") {
      const answered = new Set(
        this.messages.slice(cut).flatMap((m) => (m.role === "output" ? [m.id] : [])),
      );
      this.openCalls = last.calls.filter((call) => !answered.has(call.id));
    }
    if (saved.running !== null) {
      this.add({
        kind: "result",
        mission: this.missions,
        passed: false,
        reason: "The page was closed or reloaded.",
        seconds: 0,
        goals: [],
      });
      this.breakOff(
        `Mission ${this.missions} failed: ${saved.running}. You are at the base again.`,
      );
    } else if (this.openCalls.length > 0) {
      this.breakOff("You were interrupted.");
    }
  }

  private async save() {
    const saved: Saved = {
      version: 1,
      files: await this.disk.files(),
      items: this.items,
      messages: this.messages,
      missions: this.missions,
      path: this.testDrive ? [] : this.path,
      readings: this.readings,
      pictures: this.pictures,
      photos: this.photos,
      running: this.mission ? "the page was closed or reloaded" : null,
    };
    try {
      localStorage.setItem(this.storageKey, JSON.stringify(saved));
    } catch {
      // Storage is full or blocked: the session goes on, it is just not kept.
    }
  }
}

const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"));
const exitCodeLine = (code: number) => `(exit code ${code})`;
const round = (value: number) => Math.round(value * 100) / 100 + 0;

/** Breaks a text into lines for the terminal. */
const wrap = (text: string) => text.replace(/(?![^\n]{1,68}$)([^\n]{1,68})\s/g, "$1\n");

/** A tool call as students read it: `drive(metres: 2, steer: 10)`. */
const written = ({ tool, args }: { tool: string; args: Record<string, unknown> }) =>
  `${tool}(${Object.entries(args)
    .map(([name, value]) => `${name}: ${JSON.stringify(value)}`)
    .join(", ")})`;

const AGENT_ACCESS: Record<RobotAccess, string> = {
  tools: 'The agent can call tools. "tools" shows them as the model sees them.',
  cli: 'The agent can use the same command "robot".',
  node: `The agent can run JavaScript: node script.js. You can do the same. The library @novedu/robot is described in ${ROBOT_DTS_PATH}`,
};
const agentAccess = (access: RobotAccess[]) =>
  ROBOT_ACCESS.filter((way) => access.includes(way))
    .map((way) => wrap(AGENT_ACCESS[way]))
    .join("\n");

const help = ({
  access,
  turnOnSpot,
}: RobotPublic) => `The goal of your mission:   cat ${MISSION_FILE}
Files and folders:          ls, cat, mkdir, cp, mv, rm
Edit a file:                vim AGENTS.md
Run a script:               bash scripts/goto.sh
Save a file on your PC:     download <file>
First version of the files: restore

Drive and read the sensors:  robot --help
${agentAccess(access)}

${wrap(robotFacts(turnOnSpot))}

${wrap(access.includes("node") ? `${COMMAND_LIMIT} ${NODE_LIMIT.replaceAll("`", "")}` : COMMAND_LIMIT)}

The map does not show obstacles. It keeps a dot for each place where
the distance sensor hit something, whoever took the reading.
Pictures appear in the chat. The agent sees only its own.

Here you can drive for a test. Tags then answer with a test code.
"robot home" puts the robot back to the base after a test drive.

Ctrl+C stops a running command.
`;
