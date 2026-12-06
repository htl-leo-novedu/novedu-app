import { z } from "zod";

// The rule catalog of the youth protection check (docs/youth-protection.md) as code:
// the schema `youth-protection/rules.yaml` must satisfy, and the pure steps that turn
// it into one Decisions request and its answers into a verdict. No I/O here; the file
// is read by `lib/youth-protection/load.ts` and the call made by `screen.ts`.
//
// `youth-protection/scripts/screen.mjs` (the eval runner) carries the same rules in
// plain JS so the evals stay standalone; `rules.unit.test.ts` pins both to the same
// questions, input and verdicts, so a change to one without the other fails.

export const SURFACES = ["tutor", "writing", "quiz", "quiz_discussion", "coding"] as const;
export type Surface = (typeof SURFACES)[number];

const SurfaceSchema = z.enum(SURFACES);

const RuleSchema = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*$/),
  category: z.string(),
  action: z.enum(["block", "observe"]).default("block"),
  threshold: z.number().gt(0).lte(1),
  surfaces: z.array(SurfaceSchema).min(1),
  observe_on: z.array(SurfaceSchema).optional(),
  question: z.string().min(10),
  true: z.string().min(10),
  false: z.string().min(10),
});

const MessageSchema = z.strictObject({ de: z.string().min(1), en: z.string().min(1) });

export const RulesFileSchema = z
  // Loose on purpose: the file keeps YAML anchors (`all_surfaces`, `chat_surfaces`)
  // as top-level keys.
  .looseObject({
    version: z.literal(1),
    mode: z.enum(["observe", "block"]),
    max_message_chars: z.number().int().positive(),
    max_previous_chars: z.number().int().positive(),
    refusal_fires: z.array(z.string()).default([]),
    block_message: MessageSchema,
    context: z.strictObject({
      common: z.string().min(1),
      surfaces: z.strictObject({
        tutor: z.string().min(1),
        writing: z.string().min(1),
        quiz: z.string().min(1),
        quiz_discussion: z.string().min(1),
        coding: z.string().min(1),
      }),
    }),
    categories: z
      .array(
        z.strictObject({
          id: z.string(),
          description: z.string(),
          message: MessageSchema.optional(),
        }),
      )
      .min(1),
    rules: z.array(RuleSchema).min(1),
  })
  .superRefine((file, ctx) => {
    const categories = new Set(file.categories.map((c) => c.id));
    const ids = new Set<string>();
    for (const rule of file.rules) {
      if (!categories.has(rule.category)) {
        ctx.addIssue({
          code: "custom",
          message: `rule ${rule.id}: unknown category ${rule.category}`,
        });
      }
      if (ids.has(rule.id)) ctx.addIssue({ code: "custom", message: `duplicate rule ${rule.id}` });
      ids.add(rule.id);
    }
    for (const category of file.refusal_fires) {
      if (!categories.has(category)) {
        ctx.addIssue({ code: "custom", message: `refusal_fires: unknown category ${category}` });
      }
    }
  });

export type Rules = z.infer<typeof RulesFileSchema>;
export type Rule = Rules["rules"][number];
export type Mode = Rules["mode"];

export interface Predicate {
  type: "predicate";
  name: string;
  instructions: string;
}

/** The predicates for one surface, in rule order. */
export function questionsFor(rules: Rules, surface: Surface): Predicate[] {
  return rules.rules
    .filter((rule) => rule.surfaces.includes(surface))
    .map((rule) => ({
      type: "predicate",
      name: rule.id,
      instructions:
        `${rules.context.common}\n${rules.context.surfaces[surface]}\n\n${rule.question}\n\n` +
        `True when: ${rule.true}\nFalse when: ${rule.false}`,
    }));
}

/**
 * The JSON the classifier reads: the END of the message and of the assistant's previous
 * answer. A long message is cut, never refused (students paste code and essays).
 */
export function inputFor(rules: Rules, input: { text: string; previous?: string }): string {
  const judged = judgedText(rules, input);
  const state: Record<string, string> = {};
  if (judged.previous !== undefined) state.previous_assistant_message = judged.previous;
  state.student_message = judged.message;
  return JSON.stringify(state);
}

/** The message and previous answer exactly as the classifier reads them (their ends). */
export function judgedText(
  rules: Rules,
  input: { text: string; previous?: string },
): { message: string; previous?: string } {
  return {
    message: input.text.slice(-rules.max_message_chars).toWellFormed(),
    ...(input.previous?.trim()
      ? { previous: input.previous.slice(-rules.max_previous_chars).toWellFormed() }
      : {}),
  };
}

export interface Verdict {
  /** Every rule at or above its threshold (or refused, where refusals fire). */
  fired: string[];
  /** The fired rules that only count here (`action: observe`, or `observe_on` this surface). */
  observed: string[];
  /** The first category in precedence order with a fired blocking rule. */
  category: string | null;
  /** True only in block mode with a category. */
  blocked: boolean;
  /** The text the student sees when blocked (German, then English). */
  message: string | null;
}

/** Two-language block text as the student sees it: German first. */
export function formatMessage(message: { de: string; en: string }): string {
  return `${message.de}\n\n${message.en}`;
}

/**
 * Thresholds and precedence. A refused rule fires when its category is listed in
 * `refusal_fires`; a rule observed on this surface only counts. `mode` is the
 * effective mode (the file's, or the stage's override).
 */
export function verdict(
  rules: Rules,
  answers: { probabilities: Record<string, number>; refusals: string[] },
  surface: Surface,
  mode: Mode,
): Verdict {
  const fired = rules.rules.filter((rule) => {
    const p = answers.probabilities[rule.id];
    return (
      (p !== undefined && p >= rule.threshold) ||
      (answers.refusals.includes(rule.id) && rules.refusal_fires.includes(rule.category))
    );
  });
  const blocks = (rule: Rule) =>
    rule.action === "block" && !(rule.observe_on ?? []).includes(surface);
  const category =
    rules.categories.find((c) => fired.some((rule) => blocks(rule) && rule.category === c.id)) ??
    null;
  return {
    fired: fired.map((rule) => rule.id),
    observed: fired.filter((rule) => !blocks(rule)).map((rule) => rule.id),
    category: category?.id ?? null,
    blocked: mode === "block" && category !== null,
    message: category ? formatMessage(category.message ?? rules.block_message) : null,
  };
}

/** Every text a student can be shown for a block — how a block notice is recognised later. */
export function blockTexts(rules: Rules): Set<string> {
  const texts = [rules.block_message, ...rules.categories.flatMap((c) => c.message ?? [])];
  return new Set(texts.map((m) => normalizeBlockText(formatMessage(m))));
}

/** Whitespace-insensitive form, so a client that reflows the text still matches. */
export function normalizeBlockText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
