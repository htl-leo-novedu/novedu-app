// The two shells on the robot's disk: the agent's and the student's terminal. They differ in
// what their caller may do; the commands are the same.

import { Bash, defineCommand, type IFileSystem } from "just-bash/browser";
import {
  type CommandHost,
  robotCommand,
  robotTools,
  scriptCall,
} from "@/robot-package/src/core/commands";
import type { WorldClock } from "@/robot-package/src/core/world-clock";
import type { RobotPublic } from "../activity/schema";
import { HOME } from "./disk";
import { terminalHelp } from "./help";
import { fixShell } from "./shell-fixes";

export interface ShellOptions {
  fs: IFileSystem;
  host: CommandHost;
  clock: WorldClock;
  /** Whether the shell knows the command `robot`. */
  robot: boolean;
  /** Whether the shell knows the command `node`. */
  node: boolean;
  /** Ends a script but keeps its output. */
  scriptLimit?: () => AbortSignal | undefined;
  /** Hears of every command to the robot, also of those in a script. */
  onRun?: (command: string) => void;
}

export function createShell({
  fs,
  host,
  clock,
  robot,
  node,
  scriptLimit,
  onRun,
}: ShellOptions): Bash {
  const bash = new Bash({
    fs,
    cwd: HOME,
    env: { HOME, USER: "robot", SHELL: "/bin/bash", TERM: "xterm-256color" },
    defenseInDepth: false,
    sleep: (ms) => clock.sleep(ms / 1000),
    executionLimits: { maxCommandCount: 20_000, maxLoopIterations: 20_000 },
    customCommands: robot
      ? [
          defineCommand("robot", (args, ctx) => {
            onRun?.(["robot", ...args].join(" "));
            return robotCommand(args, host, ctx.signal);
          }),
        ]
      : [],
  });
  if (node) {
    bash.registerCommand(
      defineCommand("node", async (args, ctx) => {
        // The engine loads with the first script.
        const { runNode } = await import("./node");
        return runNode(args, ctx, {
          now: () => clock.now,
          limit: scriptLimit?.(),
          call: (command, signal) => {
            onRun?.(["robot", ...command].join(" "));
            return scriptCall(command, host, signal);
          },
        });
      }),
    );
  }
  fixShell(bash);
  return bash;
}

/** The commands that only the student has. `restore` answers why it cannot, or null. */
export function addStudentCommands(
  bash: Bash,
  activity: RobotPublic,
  restore: () => Promise<string | null>,
) {
  const says = (stdout: string) => ({ stdout, stderr: "", exitCode: 0 });
  bash.registerCommand(
    defineCommand("restore", async () => {
      const refusal = await restore();
      if (refusal) return { stdout: "", stderr: `restore: ${refusal}\n`, exitCode: 1 };
      const names = Object.keys(activity.files).join(", ") || "none";
      return says(`Back to their first version: ${names}\n`);
    }),
  );
  bash.registerCommand(defineCommand("robot-help", async () => says(terminalHelp(activity))));
  if (activity.access.includes("tools")) {
    const tools = `${JSON.stringify(robotTools(activity.turnOnSpot), null, 2)}\n`;
    bash.registerCommand(defineCommand("tools", async () => says(tools)));
  }
}
