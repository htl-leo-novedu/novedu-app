// The two shells on the robot's disk: the agent's and the student's terminal. They differ in
// what their caller may do; the commands are the same.

import { Bash, defineCommand, type IFileSystem } from "just-bash/browser";
import { type CommandHost, robotCommand, robotTools } from "@/robot-package/src/core/commands";
import type { RobotPublic } from "../activity/schema";
import { HOME } from "./disk";
import { terminalHelp } from "./help";
import { fixShell } from "./shell-fixes";
import type { WorldClock } from "./world-clock";

export interface ShellOptions {
  fs: IFileSystem;
  host: CommandHost;
  clock: WorldClock;
  /** Whether the shell knows the command `robot`. */
  robot: boolean;
  /** Whether the shell knows the command `node`. */
  node: boolean;
  /** Why a script may not stop the robot now, or null. */
  stopRefusal: () => string | null;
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
  stopRefusal,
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
          sleep: (seconds) => clock.sleep(seconds),
          limit: scriptLimit?.(),
          call: async (command, signal) => {
            if (command[0] === "stop") {
              const error = stopRefusal();
              if (error) return { error };
              host.robot.stop();
              return {};
            }
            onRun?.(["robot", ...command].join(" "));
            const json = [...command, "--output-format=json"];
            return JSON.parse((await robotCommand(json, host, signal)).stdout) as object;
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
