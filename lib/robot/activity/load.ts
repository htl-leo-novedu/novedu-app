// Reading and checking a robot YAML, for the app and the CLI. Both go through the one
// strict schema: a file that fails it was never accepted as an activity.
// Pure and fetcher-injected: no database, no React.

import { parse as parseYamlText } from "yaml";
import type { ActivityLoadFailure } from "@/lib/activity-load";
import type { LlmProvider } from "@/lib/llm/provider";
import {
  type Fetcher,
  type LoadOptions,
  loadAndValidate,
  type ValidationError,
  type ValidationWarning,
} from "@/lib/prompt-fragments";
import { type RobotYaml, RobotYamlSchema } from "./schema";

export const ROBOT_NOUN = "robot activity";

export type RobotParseResult = { ok: true; robot: RobotYaml } | ActivityLoadFailure;

export function parseRobot(content: string): RobotParseResult {
  let doc: unknown;
  try {
    doc = parseYamlText(content);
  } catch {
    return { ok: false, message: "This robot activity could not be read: its YAML is not valid." };
  }
  const parsed = RobotYamlSchema.safeParse(doc);
  return parsed.success
    ? { ok: true, robot: parsed.data }
    : {
        ok: false,
        message: "This robot activity is not valid. Ask your teacher to check the file.",
      };
}

export type RobotCheckResult =
  | {
      ok: true;
      robotId: string;
      model: string;
      provider: LlmProvider;
      title: string;
      anonymous: true;
      warnings: ValidationWarning[];
    }
  | { ok: false; errors: ValidationError[]; warnings: ValidationWarning[] };

/** The authoring check behind file save, code creation and `validate --kind robot`. */
export async function loadAndCheckRobot(
  url: string,
  fetchImpl: Fetcher,
  opts: LoadOptions = {},
): Promise<RobotCheckResult> {
  const valid = await loadAndValidate<RobotYaml>(
    url,
    fetchImpl,
    opts,
    RobotYamlSchema,
    "ROBOT_SCHEMA_ERROR",
  );
  if (!valid.ok) return { ok: false, errors: [valid.error], warnings: [] };
  const { id, title, llm } = valid.data;
  return {
    ok: true,
    robotId: id,
    model: llm.model,
    provider: llm.provider,
    title,
    anonymous: true,
    warnings: [],
  };
}
