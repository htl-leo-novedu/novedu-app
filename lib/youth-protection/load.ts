import { readFileSync } from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { type Rules, RulesFileSchema } from "@/lib/youth-protection/rules";

// Reads `youth-protection/rules.yaml` relative to the working directory: the repo root
// under `next dev` / `next start`, `/app` in the image, where the Dockerfile copies the
// file (output tracing does not pick it up by itself, like `drizzle/`). A broken file
// throws, and instrumentation.ts lets that stop the boot.
//
// SERVER-ONLY.

export const RULES_FILE = path.join("youth-protection", "rules.yaml");

export function loadRules(file = path.join(process.cwd(), RULES_FILE)): Rules {
  let raw: unknown;
  try {
    raw = YAML.parse(readFileSync(file, "utf8"), { merge: true });
  } catch (error) {
    throw new Error(`Youth protection rules: cannot read ${RULES_FILE}`, { cause: error });
  }
  const parsed = RulesFileSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .slice(0, 5)
      .map((issue) => `${issue.path.join(".") || "(file)"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Youth protection rules: ${RULES_FILE} is invalid: ${issues}`);
  }
  return parsed.data;
}
