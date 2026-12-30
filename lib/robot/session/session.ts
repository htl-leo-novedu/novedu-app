// One student's robot: the simulated world, the disk with its two shells, the agent's
// loop and the mission rules. Lives outside React; components subscribe to it. Files,
// chat and the last path are kept in the browser (localStorage), nothing on the server.

import RAPIER from "@dimforge/rapier3d-compat";
import type { Bash } from "just-bash/browser";
import {
  type CommandHost,
  MAX_PICTURES,
  type Photo,
  photoCaption,
  robotTool,
} from "@/robot-package/src/core/commands";
import { type Beam, RobotPhysics, STEP_SECONDS } from "@/robot-package/src/core/robot";
import { clock, WorldClock } from "@/robot-package/src/core/world-clock";
import { ROBOT_DTS } from "@/robot-package/src/on-robot.generated";
import { BASE_HALF_SIZE, MISSION_FILE, type Point, type RobotPublic } from "../activity/schema";
import { MAX_COMMAND_SECONDS, ROBOT_DTS_PATH } from "../core/command-docs";
import { checkGoals, randomTagCode } from "../core/goal";
import {
  addTokens,
  conversationChars,
  MAX_AGENTS_MD_CHARS,
  MAX_COMMAND_OUTPUT_CHARS,
  MAX_CONVERSATION_CHARS,
  type MissionTokens,
  NO_TOKENS,
  type RobotCall,
  type RobotMessage,
  type RobotStepInput,
  type StepTokens,
} from "../core/messages";
import type { RobotStepResult } from "../server/actions";
import type { Camera } from "./camera";
import { type ChatItem, type EventIcon, minutes, type NewChatItem, writtenCall } from "./chat";
import { DISK_BYTES, Disk, HOME } from "./disk";
import { addStudentCommands, createShell } from "./shells";
import { loadSaved, store } from "./storage";

interface Mission {
  number: number;
  text: string;
  seconds: number;
  codes: Record<string, string>;
  hasLeft: boolean;
  tokens: MissionTokens;
}

type Shooter = Pick<Camera, "shoot">;

export interface SessionOptions {
  activity: RobotPublic;
  code: string;
  storageKey: string;
  step: (input: RobotStepInput) => Promise<RobotStepResult>;
  /** The camera of the page unless a test brings its own. */
  camera?: (activity: RobotPublic) => Promise<Shooter>;
}

/** Loaded with the first picture, since three.js is large. */
const pageCamera = async (activity: RobotPublic): Promise<Shooter> => {
  const { Camera } = await import("./camera");
  return Camera.open(activity);
};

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
const AGENT_DRIVES = "the agent is driving, wait until the robot is back";

export class RobotSession {
  readonly activity: RobotPublic;
  readonly disk = new Disk();
  readonly robot: RobotPhysics;
  /** The student's shell; the terminal adds its own commands. */
  readonly terminal: Bash;
  private readonly agent: Bash;
  /** Ends a script or tool call of the agent early enough that its output survives. */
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
  private readonly clock = new WorldClock(() => this.stepWorld());
  /** Ends the running loop of the agent. */
  private abort: AbortController | null = null;
  private openCalls: RobotCall[] = [];
  /** Whether the agent already heard that the robot stands still, and did nothing since. */
  private idleTold = false;
  private pendingEvents: string[] = [];
  /** Pictures of the running step; the agent gets them after the outputs of its commands. */
  private pendingPhotos: RobotMessage[] = [];
  private photos = 0;
  /** The world stands still for a picture: a slow computer must not cost mission time. */
  private exposing = false;
  private readonly openCamera: NonNullable<SessionOptions["camera"]>;
  private camera: Promise<Shooter> | null = null;
  private tagSeen: string | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  static async open(options: SessionOptions): Promise<RobotSession> {
    await RAPIER.init();
    const session = new RobotSession(options);
    await session.load();
    return session;
  }

  private constructor({ activity, code, storageKey, step, camera = pageCamera }: SessionOptions) {
    this.activity = activity;
    this.code = code;
    this.storageKey = storageKey;
    this.step = step;
    this.openCamera = camera;
    this.robot = new RobotPhysics(RAPIER, {
      ...activity.world,
      models: [...activity.world.models, ...activity.billboards],
    });
    this.robot.onBump = (side) => this.sense("bump", `Bump at the ${side}`);
    this.disk.onChange = () => this.changed();

    const node = activity.access.includes("node");
    this.agentHost = this.hostFor("agent", {
      driveRefusal: () => (this.mission ? null : "you can drive only on a mission"),
    });
    this.agent = createShell({
      fs: this.disk.view(() => null),
      host: this.agentHost,
      clock: this.clock,
      robot: activity.access.includes("cli"),
      node,
      scriptLimit: () => this.commandLimit,
    });
    this.terminal = createShell({
      fs: this.disk.view(() => (this.mission ? LOCKED : null)),
      host: this.hostFor("student", {
        driveRefusal: () => (this.mission ? AGENT_DRIVES : null),
        beforeDrive: () => this.startTestDrive(),
        lightRefusal: () => (this.mission ? AGENT_DRIVES : null),
        home: () => {
          if (this.mission) return "the robot is on a mission";
          this.robot.home();
          this.testDrive = false;
          this.clearPath();
          return null;
        },
      }),
      clock: this.clock,
      // Students can always try the robot, whatever their agent may use.
      robot: true,
      node,
      onRun: (command) => {
        if (!/^robot (drive|turn)\b/.test(command) || command === this.terminalDrive) return;
        this.terminalDrive = command;
        this.changed();
      },
    });
    addStudentCommands(this.terminal, activity, async () => {
      if (this.mission) return LOCKED;
      await this.disk.fill(activity.files);
      return null;
    });
  }

  /** The robot as the commands of the agent or of the student reach it. */
  private hostFor(
    by: "agent" | "student",
    rules: Pick<CommandHost, "driveRefusal" | "beforeDrive" | "lightRefusal" | "home">,
  ): CommandHost {
    return {
      ...rules,
      robot: this.robot,
      turnOnSpot: this.activity.turnOnSpot,
      night: this.activity.night,
      sleep: (seconds) => this.clock.sleep(seconds),
      mission: () => this.mission && { number: this.mission.number, secondsLeft: this.secondsLeft },
      readTag: (name) => this.readTag(name),
      measureDistance: (angle) => this.measureDistance(angle),
      takePhoto: (angle) => this.takePhoto(angle, by),
    };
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
    this.timer = setInterval(() => this.tick(), CLOCK_MS);
    const saveNow = () => void this.save();
    window.addEventListener("pagehide", saveNow);
    return () => {
      if (this.timer) clearInterval(this.timer);
      window.removeEventListener("pagehide", saveNow);
      saveNow();
    };
  }

  private tick() {
    const now = performance.now();
    // While the agent thinks, time runs normally at every speed. Its thinking would
    // otherwise use up more of the mission, and a faster mission would be a harder one.
    const speed = this.exposing ? 0 : this.thinking ? 1 : this.speed;
    const seconds = (now - this.lastTick) / 1000;
    this.lastTick = now;
    this.advance(seconds * speed);
    if (now - this.lastFrame < FRAME_MS) return;
    this.lastFrame = now;
    this.frame++;
    for (const listener of this.frameListeners) listener();
  }

  /** Lets simulated time pass. The page does it through `run`, a test directly. */
  advance(seconds: number) {
    this.clock.advance(seconds);
  }

  setSpeed(speed: number) {
    this.speed = speed;
    this.changed();
  }

  private stepWorld() {
    const { robot, mission } = this;
    robot.step();
    if (this.beam && this.beam.until < this.clock.now) this.beam = null;
    if (this.look && this.look.until < this.clock.now) this.look = null;
    const at = robot.position;
    const last = this.path.at(-1);
    if (!last || Math.hypot(at[0] - last[0], at[1] - last[1]) > 0.2) {
      if (mission || this.testDrive) this.path.push([round(at[0]), round(at[1])]);
    }
    if (!mission) return;

    const before = mission.seconds;
    mission.seconds += STEP_SECONDS;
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
    this.beam = { ...beam, until: this.clock.now + BEAM_SECONDS };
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
    this.exposing = true;
    try {
      this.camera ??= this.openCamera(this.activity);
      const camera = await this.camera;
      const { position, heading, light } = this.robot;
      const at: Point = [round(position[0]), round(position[1])];
      const direction = Math.round(heading + angle + 360) % 360;
      const image = camera.shoot(
        position,
        heading + angle,
        light === null ? null : heading + light,
      );
      const name = `photo-${++this.photos}`;
      const kept = Object.entries(this.pictures).slice(1 - KEPT_PICTURES);
      this.pictures = { ...Object.fromEntries(kept), [name]: image };
      this.look = { from: at, direction, until: this.clock.now + LOOK_SECONDS };
      const photo = { name, at, direction };
      this.add({ kind: "photo", name, caption: photoCaption(photo), by });
      if (by === "agent") this.pendingPhotos.push({ role: "photo", ...photo });
      return photo;
    } catch (error) {
      console.error("robot: no picture", error);
      this.camera = null;
      return null;
    } finally {
      this.exposing = false;
      this.lastTick = performance.now();
    }
  }

  clearReadings() {
    this.readings = [];
    this.changed();
  }

  private readTag(name: string): string {
    this.readTags.add(name);
    this.changed();
    return this.mission?.codes[name] ?? `TEST-${name}`;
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

  private add(item: NewChatItem): number {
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
    this.abort?.abort();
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
  }

  // ---- missions --------------------------------------------------------------------

  async startMission(text: string) {
    if (this.busy || this.mission) return;
    this.missions++;
    this.robot.home();
    // Every mission starts in the same state, whatever the student tried before.
    this.robot.light = null;
    this.testDrive = false;
    this.clearPath();
    this.tagSeen = this.robot.tagInRange;
    const { world, tagTexts } = this.activity;
    const codes = Object.fromEntries(
      Object.keys(world.tags).map((name) => [name, tagTexts[name] ?? randomTagCode()]),
    );
    const mission: Mission = {
      number: this.missions,
      text,
      seconds: 0,
      codes,
      hasLeft: false,
      tokens: NO_TOKENS,
    };
    this.mission = mission;
    // Every mission starts from the prompt and the files alone, so it can be repeated.
    if (this.messages.length > 0) this.add({ kind: "fresh", why: "mission" });
    this.messages = [];
    this.add({ kind: "mission", text, mission: mission.number });
    await this.converse(this.missionStart(mission));
  }

  private missionStart(mission: Mission): string {
    const start = `Mission ${mission.number} starts. You are at the base, 0,0, heading 0. Time: ${clock(this.missionSeconds)} minutes.`;
    return mission.text
      ? `[${start} The student's instructions:]\n${mission.text}`
      : `[${start} The student wrote no message.]`;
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
      tokens: mission.tokens,
    });
    this.mission = null;
    const checks = goals.map((goal) => ` ${goal.label}: ${goal.passed ? "yes" : goal.detail}`);
    this.breakOff(
      `Mission ${mission.number} ended after ${clock(mission.seconds)}: ${passed ? "success" : "failed"}. ${failure ?? ""}${checks.join("")} You are at the base again.`,
    );
    // The map keeps the path up to where the robot stopped.
    this.robot.home();
    this.robot.light = null;
    this.changed();
  }

  /**
   * Adds a step to the mission it belongs to. When the time runs out or the student cancels
   * while the model thinks, that step's tokens arrive after the result is shown.
   */
  private countTokens(mission: Mission, step: StepTokens) {
    mission.tokens = addTokens(mission.tokens, step);
    this.items = this.items.map((item) =>
      item.kind === "result" && item.mission === mission.number
        ? { ...item, tokens: mission.tokens }
        : item,
    );
    this.changed();
  }

  // ---- the agent -------------------------------------------------------------------

  /** Runs the agent from a new message until its turn (at the base) or the mission ends. */
  private async converse(text: string) {
    this.busy = true;
    this.abort = new AbortController();
    const { signal } = this.abort;
    // What the last command of an earlier turn left behind.
    this.pendingEvents = [];
    this.pendingPhotos = [];
    this.idleTold = false;
    this.messages.push({ role: "user", text });
    this.changed();
    let failures = 0;
    while (!signal.aborted) {
      this.makeRoom(text);
      this.thinking = true;
      this.changed();
      const { mission } = this;
      const answer = await this.ask();
      if (mission && answer.tokens) this.countTokens(mission, answer.tokens);
      if (signal.aborted) return;
      this.thinking = false;

      if (!answer.ok) {
        const final = answer.reason !== "failed" || ++failures > 2;
        if (!final) {
          await this.clock.sleep(2);
          continue;
        }
        this.add({ kind: answer.reason === "blocked" ? "blocked" : "error", text: answer.message });
        if (answer.reason === "blocked") this.messages.pop();
        if (this.mission) void this.endMission("The agent could not work.");
        else this.finishTurn();
        return;
      }

      failures = 0;
      // Providers refuse a conversation with an empty message, and this one says nothing.
      const said = answer.text.trim() !== "";
      if (said || answer.calls.length > 0) {
        this.messages.push({ role: "agent", text: answer.text, calls: answer.calls });
      }
      if (said) this.add({ kind: "agent", text: answer.text });
      this.openCalls = [...answer.calls];
      for (const call of answer.calls) {
        const output = await this.execute(call, signal);
        if (output === null) return;
        this.openCalls.shift();
        this.messages.push({ role: "output", id: call.id, text: output });
        this.changed();
      }
      this.messages.push(...this.pendingPhotos.splice(0));
      if (answer.calls.length > 0) {
        this.idleTold = false;
        continue;
      }

      if (!this.mission) {
        this.finishTurn();
        return;
      }
      if (this.atBase && this.mission.hasLeft) {
        void this.endMission(null);
        return;
      }
      // It knows that the robot stands still and does nothing: nothing more will happen.
      if (this.idleTold) {
        void this.endMission(
          this.atBase
            ? "The agent had nothing to do, so the robot stayed at the base."
            : "The robot stopped away from the base, and the agent did nothing more.",
        );
        return;
      }
      const events = await this.waitForEvent(signal);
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
  private async execute(call: RobotCall, signal: AbortSignal) {
    if (this.mission) {
      const { tokens } = this.mission;
      this.mission.tokens = { ...tokens, toolCalls: (tokens.toolCalls ?? 0) + 1 };
    }
    const id = this.add({
      kind: "command",
      ...("tool" in call ? { command: writtenCall(call), tool: true } : { command: call.command }),
    });
    let output: string;
    let failed = false;
    // A script that loops forever must not keep the agent from its sensor messages.
    const limit = new AbortController();
    let running = true;
    const early = new AbortController();
    this.commandLimit = early.signal;
    void this.clock
      .sleep(MAX_COMMAND_SECONDS)
      .then(() => {
        early.abort();
        return this.clock.sleep(1);
      })
      .then(() => running && limit.abort());
    const ends = AbortSignal.any([signal, limit.signal]);
    try {
      const result =
        "tool" in call
          ? await this.callTool(call.tool, call.args, AbortSignal.any([signal, early.signal]))
          : await this.agent.exec(ONE_STREAM + call.command, { cwd: HOME, signal: ends });
      failed = result.exitCode !== 0;
      const exitCode = failed && !("tool" in call) ? `(exit code ${result.exitCode})` : "";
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
    if (signal.aborted) return null;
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

  /**
   * The agent sleeps away from the base (or before leaving it) until something happens. When
   * the robot stands still, it is told so once; if it then does nothing, the mission ends.
   */
  private async waitForEvent(signal: AbortSignal): Promise<string | null> {
    this.changed();
    const start = this.clock.now;
    while (!signal.aborted && this.pendingEvents.length === 0) {
      if (this.clock.now - start >= IDLE_WAKE_SECONDS) {
        this.idleTold = true;
        this.sense("info", `The robot has not moved for ${IDLE_WAKE_SECONDS} seconds`);
        if (this.atBase && this.mission && !this.mission.hasLeft) {
          this.pendingEvents.push("You are still at the base. The mission is not over.");
        }
        break;
      }
      await this.clock.sleep(0.5);
    }
    return signal.aborted ? null : this.takeEvents();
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

  private async fillDisk(files: Record<string, string>, executables?: string[]) {
    if (this.activity.access.includes("node")) {
      await this.disk.raw.mkdir(dirname(ROBOT_DTS_PATH), { recursive: true });
      await this.disk.raw.writeFile(ROBOT_DTS_PATH, ROBOT_DTS);
    }
    const mission = `# ${this.activity.title}\n\n${this.activity.mission.trimEnd()}\n`;
    return this.disk.fill({ ...files, [MISSION_FILE]: mission }, executables);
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
    const saved = loadSaved(this.storageKey);
    await this.fillDisk(saved?.files ?? this.activity.files, saved?.executables);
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
    if (saved.running) {
      this.add({
        kind: "result",
        mission: this.missions,
        passed: false,
        reason: "The page was closed or reloaded.",
        seconds: 0,
        goals: [],
        tokens: saved.tokens,
      });
      this.breakOff(
        `Mission ${this.missions} failed: the page was closed or reloaded. You are at the base again.`,
      );
    } else if (this.openCalls.length > 0) {
      this.breakOff("You were interrupted.");
    }
  }

  private async save() {
    store(this.storageKey, {
      version: 1,
      files: await this.disk.files(),
      executables: await this.disk.executables(),
      items: this.items,
      messages: this.messages,
      missions: this.missions,
      path: this.testDrive ? [] : this.path,
      readings: this.readings,
      pictures: this.pictures,
      photos: this.photos,
      running: this.mission !== null,
      tokens: this.mission?.tokens,
    });
  }
}

const dirname = (path: string) => path.slice(0, path.lastIndexOf("/"));
const round = (value: number) => Math.round(value * 100) / 100 + 0;
