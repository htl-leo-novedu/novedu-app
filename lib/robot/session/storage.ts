// What the browser keeps of a student's robot (localStorage, per user and code). Nothing
// of it is on the server.

import type { Point } from "../activity/schema";
import type { MissionTokens, RobotMessage } from "../core/messages";
import type { ChatItem } from "./chat";

export interface Saved {
  version: 1;
  files: Record<string, string>;
  /** The files that may be run as a command. */
  executables?: string[];
  items: ChatItem[];
  messages: RobotMessage[];
  missions: number;
  path: Point[];
  readings?: Point[];
  pictures?: Record<string, string>;
  photos?: number;
  /** Whether a mission was running, which a reload ends. */
  running: boolean;
  /** What the running mission has used. */
  tokens?: MissionTokens;
}

/** Null when there is nothing, or nothing that can be read: the student then starts anew. */
export function loadSaved(key: string): Saved | null {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Saved | null;
    return saved?.version === 1 ? saved : null;
  } catch {
    return null;
  }
}

export function store(key: string, saved: Saved) {
  try {
    localStorage.setItem(key, JSON.stringify(saved));
  } catch {
    // Storage is full or blocked: the session goes on, it is just not kept.
  }
}
