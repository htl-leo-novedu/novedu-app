// The check when the robot is back at the base: files against the teacher's criteria.

import { type Goal, tagReference } from "../activity/schema";

export interface GoalResult {
  /** The criterion in words, without giving away a value. */
  label: string;
  passed: boolean;
  /** What was found; shown for a failed criterion. */
  detail: string;
}

/** `readFile` answers null for a missing file. */
export async function checkGoals(
  goals: Goal[],
  tagCodes: Record<string, string>,
  readFile: (path: string) => Promise<string | null>,
): Promise<GoalResult[]> {
  return Promise.all(
    goals.map(async (goal) => {
      const expected = goal.array_contains.map((value) => {
        const tag = tagReference(value);
        return String(tag === null ? value : tagCodes[tag]);
      });
      const values = expected.length === 1 ? "the value" : `all ${expected.length} values`;
      const label = `${goal.file} is a JSON array with ${values}`;
      const fail = (detail: string) => ({ label, passed: false, detail });

      const content = await readFile(goal.file);
      if (content === null) return fail(`${goal.file} does not exist.`);
      let parsed: unknown;
      try {
        parsed = JSON.parse(content);
      } catch {
        return fail(`${goal.file} is not valid JSON.`);
      }
      if (!Array.isArray(parsed)) return fail(`${goal.file} is valid JSON, but not an array.`);
      const actual = new Set(parsed.map(String));
      const found = expected.filter((value) => actual.has(value)).length;
      const detail = `${found} of ${expected.length} ${expected.length === 1 ? "value is" : "values are"} correct.`;
      return { label, passed: found === expected.length, detail };
    }),
  );
}

// No 0/O, 1/I/L: a student may read a code off the screen.
const CODE_CHARS = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function randomTagCode(random: () => number = Math.random): string {
  return Array.from({ length: 6 }, () => CODE_CHARS[Math.floor(random() * CODE_CHARS.length)]).join(
    "",
  );
}
