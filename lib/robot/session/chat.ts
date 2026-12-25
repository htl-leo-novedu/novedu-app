// What the chat of the robot page shows. The model's own conversation is separate
// (core/messages.ts): it is shorter, and a mission starts it anew.

import type { GoalResult } from "../core/goal";
import type { MissionTokens } from "../core/messages";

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
      /** Missing in results from before the robot counted tokens. */
      tokens?: MissionTokens;
    }
);
export type NewChatItem = ChatItem extends infer T
  ? T extends ChatItem
    ? Omit<T, "id" | "at">
    : never
  : never;

/** Seconds in words: `1 minute`, `2.5 minutes`. */
export const minutes = (seconds: number) =>
  seconds === 60 ? "1 minute" : `${Math.round((seconds / 60) * 10) / 10} minutes`;

/** A tool call as students read it: `drive(metres: 2, steer: 10)`. */
export const writtenCall = ({ tool, args }: { tool: string; args: Record<string, unknown> }) =>
  `${tool}(${Object.entries(args)
    .map(([name, value]) => `${name}: ${JSON.stringify(value)}`)
    .join(", ")})`;
