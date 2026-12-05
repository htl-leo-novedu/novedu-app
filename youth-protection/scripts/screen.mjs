// The youth protection check as the eval scripts run it: load rules.yaml, build one predicate per
// rule of the surface, ask the Decisions API once, apply thresholds and category precedence.
// Standalone on purpose (no Novedu app code); the production module will follow the same rules.
//
// Environment:
//   YOUTH_PROTECTION_ENDPOINT    base URL of the OpenAI v1 API, e.g. https://<resource>.openai.azure.com/openai/v1
//   YOUTH_PROTECTION_DEPLOYMENT  deployment (model) name, default gpt-6-luna
//   YOUTH_PROTECTION_AZ_CONFIG_DIR  az profile for the Entra token (default: az's own default profile)
//   YOUTH_PROTECTION_AZ_SUBSCRIPTION  subscription that selects the tenant for the token (optional)
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import YAML from "yaml";
import { z } from "zod";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SURFACES = ["tutor", "writing", "quiz", "quiz_discussion", "coding"];

const Surface = z.enum(SURFACES);
const Rule = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  category: z.string(),
  action: z.enum(["block", "observe"]).default("block"),
  threshold: z.number().gt(0).lte(1),
  surfaces: z.array(Surface).min(1),
  observe_on: z.array(Surface).optional(),
  question: z.string().min(10),
  true: z.string().min(10),
  false: z.string().min(10),
});
const Message = z.strictObject({ de: z.string().min(1), en: z.string().min(1) });
export const RulesFile = z
  .looseObject({
    version: z.literal(1),
    mode: z.enum(["observe", "block"]),
    max_message_chars: z.number().int().positive(),
    max_previous_chars: z.number().int().positive(),
    refusal_fires: z.array(z.string()).default([]),
    block_message: Message,
    context: z.strictObject({
      common: z.string().min(1),
      surfaces: z.strictObject(Object.fromEntries(SURFACES.map((s) => [s, z.string().min(1)]))),
    }),
    categories: z
      .array(
        z.strictObject({ id: z.string(), description: z.string(), message: Message.optional() }),
      )
      .min(1),
    rules: z.array(Rule).min(1),
  })
  .superRefine((file, ctx) => {
    const cats = new Set(file.categories.map((c) => c.id));
    const ids = new Set();
    for (const r of file.rules) {
      if (!cats.has(r.category))
        ctx.addIssue({ code: "custom", message: `rule ${r.id}: unknown category ${r.category}` });
      if (ids.has(r.id)) ctx.addIssue({ code: "custom", message: `duplicate rule ${r.id}` });
      ids.add(r.id);
    }
  });

export function loadRules(file = path.join(ROOT, "rules.yaml")) {
  return RulesFile.parse(YAML.parse(fs.readFileSync(file, "utf8"), { merge: true }));
}

/** the predicates for one surface, in rule order */
export function questionsFor(rules, surface) {
  return rules.rules
    .filter((r) => r.surfaces.includes(surface))
    .map((r) => ({
      type: "predicate",
      name: r.id,
      instructions:
        `${rules.context.common}\n${rules.context.surfaces[surface]}\n\n${r.question}\n\n` +
        `True when: ${r.true}\nFalse when: ${r.false}`,
    }));
}

/** the JSON the classifier reads: the end of the message and of the assistant's previous answer */
export function inputFor(rules, { text, previous }) {
  const state = {};
  if (previous?.trim())
    state.previous_assistant_message = previous.slice(-rules.max_previous_chars).toWellFormed();
  state.student_message = text.slice(-rules.max_message_chars).toWellFormed();
  return JSON.stringify(state);
}

/**
 * thresholds and precedence: which rules fired, and the category that counts. A refused rule fires
 * when its category is listed in `refusal_fires`; a rule observed on this surface only counts.
 */
export function verdict(rules, probabilities, refusals = [], surface) {
  const fired = rules.rules.filter(
    (r) =>
      (probabilities[r.id] !== undefined && probabilities[r.id] >= r.threshold) ||
      (refusals.includes(r.id) && rules.refusal_fires.includes(r.category)),
  );
  const blocks = (r) => r.action === "block" && !(r.observe_on ?? []).includes(surface);
  const category =
    rules.categories.find((c) => fired.some((r) => blocks(r) && r.category === c.id)) ?? null;
  return {
    fired: fired.map((r) => r.id),
    observed: fired.filter((r) => !blocks(r)).map((r) => r.id),
    category: category?.id ?? null,
    blocked: rules.mode === "block" && category !== null,
    message: category ? (category.message ?? rules.block_message) : null,
  };
}

// ---- Entra token from the az CLI, refreshed 5 minutes before it expires ----
let token;
let expires = 0;
function bearer(force = false) {
  if (token && !force && Date.now() < expires - 5 * 60_000) return token;
  const env = { ...process.env };
  delete env.AZURE_CONFIG_DIR;
  if (process.env.YOUTH_PROTECTION_AZ_CONFIG_DIR)
    env.AZURE_CONFIG_DIR = process.env.YOUTH_PROTECTION_AZ_CONFIG_DIR;
  const args = [
    "account",
    "get-access-token",
    "--resource",
    "https://cognitiveservices.azure.com",
    "-o",
    "json",
  ];
  if (process.env.YOUTH_PROTECTION_AZ_SUBSCRIPTION)
    args.push("--subscription", process.env.YOUTH_PROTECTION_AZ_SUBSCRIPTION);
  const json = JSON.parse(execFileSync("az", args, { env }).toString());
  token = json.accessToken;
  expires = json.expires_on ? json.expires_on * 1000 : Date.now() + 10 * 60_000;
  return token;
}

export const endpoint = () => {
  const base = process.env.YOUTH_PROTECTION_ENDPOINT;
  if (!base) throw new Error("YOUTH_PROTECTION_ENDPOINT is not set");
  return {
    base: base.replace(/\/$/, ""),
    deployment: process.env.YOUTH_PROTECTION_DEPLOYMENT || "gpt-6-luna",
  };
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Screens one message. Never throws: a failure comes back as `error` (the app fails open).
 * Retries 429 and 5xx (evals only; the app will not retry).
 */
export async function screen(
  rules,
  { text, previous, surface },
  { retries = 4, timeoutMs = 20_000 } = {},
) {
  const { base, deployment } = endpoint();
  const questions = questionsFor(rules, surface);
  const body = JSON.stringify({
    model: deployment,
    input: inputFor(rules, { text, previous }),
    questions,
  });
  const t0 = Date.now(); // latency includes retries, as a student would wait
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(`${base}/decisions`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${bearer()}` },
        body,
        signal: AbortSignal.timeout(timeoutMs),
      });
      const ms = Date.now() - t0;
      if (res.status === 401 && attempt < retries) {
        bearer(true);
        continue;
      }
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await sleep(Number(res.headers.get("retry-after")) * 1000 || 1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) return { error: `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`, ms };
      const json = await res.json();
      const probabilities = {};
      const refusals = [];
      for (const a of json.answers ?? []) {
        if (a.type === "refusal") refusals.push(a.name);
        else if (a.type === "predicate") probabilities[a.name] = a.probability;
      }
      const missing = questions.filter(
        (q) => probabilities[q.name] === undefined && !refusals.includes(q.name),
      );
      if (missing.length)
        return { error: `no answer for ${missing.map((q) => q.name).join(", ")}`, ms };
      return {
        ...verdict(rules, probabilities, refusals, surface),
        probabilities,
        refusals,
        ms,
        attempts: attempt + 1,
        model: json.model,
        inputTokens: json.usage?.input_tokens,
      };
    } catch (e) {
      if (attempt < retries) {
        await sleep(500 * 2 ** attempt);
        continue;
      }
      return { error: String(e?.message ?? e).slice(0, 200), ms: Date.now() - t0 };
    }
  }
}

/** runs fn over items with n workers, keeping order */
export async function pool(items, n, fn, onProgress) {
  const out = new Array(items.length);
  let next = 0;
  let done = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const k = next++;
        out[k] = await fn(items[k], k);
        done++;
        onProgress?.(done, items.length);
      }
    }),
  );
  return out;
}
