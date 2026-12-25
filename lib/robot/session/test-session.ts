// A robot session for tests: a scripted model, a storage of its own and a fast clock. Only
// tests import this file.

import { onTestFinished, vi } from "vitest";
import { type RobotCall, RobotStepInput } from "../core/messages";
import type { RobotStepResult } from "../server/actions";
import { testActivity } from "../test-fixtures";
import { RobotSession } from "./session";

/** What the model answers in one step: a text, calls, a whole result (now or later), or nothing ever. */
type Reply = string | RobotCall[] | RobotStepResult | Promise<RobotStepResult> | "never";

const toResult = async (reply: Reply): Promise<RobotStepResult> => {
  if (typeof reply === "string") return { ok: true, text: reply, calls: [] };
  return Array.isArray(reply) ? { ok: true, text: "", calls: reply } : reply;
};

/** One shell command as the model asks for it. */
export const bash = (command: string, id = "1"): RobotCall[] => [{ id, command }];

/** A picture that says where the camera looked. */
export const shotAt = (direction: number) => `data:image/jpeg;base64,${btoa(String(direction))}`;

/** Replaces the browser's storage; a second session with the same one is a reload. */
export function fakeStorage(content: Record<string, string> = {}) {
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => content[key] ?? null,
    setItem: (key: string, value: string) => {
      content[key] = value;
    },
  });
  return content;
}

/**
 * Opens a session whose time runs about a thousand times faster. The model gives `replies`
 * in order and then only "Done."; `steps` holds what it was asked, checked as the server
 * checks it.
 */
export async function openSession({
  activity = {},
  replies = [],
  stopped = false,
}: {
  activity?: object;
  replies?: Reply[];
  /** Time passes only through `session.advance`. */
  stopped?: boolean;
} = {}) {
  const steps: RobotStepInput[] = [];
  /** Where the light pointed on each picture, or null. */
  const lights: (number | null)[] = [];
  const session = await RobotSession.open({
    activity: testActivity(activity),
    code: "a1b2c3d4e5",
    storageKey: "robot",
    step: async (input) => {
      steps.push(RobotStepInput.parse(structuredClone(input)));
      const reply = replies[steps.length - 1] ?? "Done.";
      return reply === "never" ? new Promise(() => {}) : toResult(reply);
    },
    camera: async () => ({
      shoot: (_at, heading, light) => {
        lights.push(light === null ? null : (Math.round(light) + 360) % 360);
        return shotAt((Math.round(heading) + 360) % 360);
      },
    }),
  });
  if (!stopped) {
    const timer = setInterval(() => session.advance(5), 0);
    onTestFinished(() => clearInterval(timer));
  }
  return { session, steps, lights };
}

/** The outputs that the model saw in a step. */
export const outputs = (step: RobotStepInput | undefined) =>
  (step?.messages ?? []).flatMap((message) => (message.role === "output" ? [message.text] : []));

/** How the latest mission ended. */
export const lastResult = (session: RobotSession) =>
  session.items.findLast((item) => item.kind === "result");
