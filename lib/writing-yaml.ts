import { asBool, asString, parseActivityYaml } from "./activity-load";
import type { LlmProvider, ReasoningLevel } from "./llm/provider";
import type { FragmentBlock } from "./prompt-fragments";
import { readFragmentBlock } from "./prompt-fragments/block";
import type { WritingPublic } from "./writing-types";

// LENIENT runtime parse of a writing YAML — the STUDENT path. Writing activities
// are stored in `novedu_files` under `kind: "writing"`. This is a small typed read
// that checks just the essentials needed to run the activity, with a friendly
// message when something required is missing, so a student never hits a hard crash.
// It is NOT the authoring gate: the strict schema/Zod validator that blocks a bad
// SAVE lives in `lib/writing-validate.ts` (`WritingYamlSchema`) and is deliberately
// separate and stricter than this read.
//
// SERVER-SIDE: parses YAML and exposes the server-only `instructions` (the
// teacher's system prompt) and `model`. The student render path must call
// `toPublicWriting` before sending anything to the browser, so those never cross
// the wire.

/** A fully parsed writing activity. `instructions` and `model` are server-side only. */
export interface Writing {
  id: string;
  name: string;
  title?: string;
  description?: string;
  /**
   * Privacy flag, read LIVE from the YAML. DEFAULT `false` (the writing
   * divergence): review and the Save feature need attribution, so writing opts
   * IN to attribution by default. A teacher who wants ephemeral writing sets
   * `anonymous: true`, which disables saving.
   */
  anonymous: boolean;
  /** The model id that drives the feedback chat. SERVER-ONLY. */
  model: string;
  /** The LLM provider serving `model` (`llm.provider`, default OpenRouter). SERVER-ONLY. */
  provider: LlmProvider;
  /**
   * Optional reasoning effort for `model` (`llm.reasoning`). Absent ⇒ no
   * `reasoning_effort` is sent and the model's own default applies. SERVER-ONLY.
   */
  reasoning?: ReasoningLevel;
  /**
   * The teacher-provided system prompt for the feedback chat. SERVER-ONLY. `loadWriting`
   * renders its inline `{{fragment}}` / `{{file}}` markers in place (`resolveWriting`);
   * `parseWriting` alone leaves it as authored.
   */
  instructions: string;
  /**
   * The unresolved document-level fragment block (server-only, transient). `parseWriting`
   * leaves it here for `loadWriting` to render `instructions` against; the shared
   * `resolveInstructions` then clears it (`EMPTY_FRAGMENT_BLOCK`) so no stale block
   * lingers on the loaded activity. Never reaches the browser (`toPublicWriting` drops it).
   */
  fragmentBlock: FragmentBlock;
  /** Optional starter text prefilled into the editor. */
  placeholder?: string;
}

/** How this kind names itself in its student-facing load messages. */
export const WRITING_NOUN = "writing activity";

export type WritingParseResult = { ok: true; writing: Writing } | { ok: false; message: string };

/**
 * Parses and lightly validates a writing YAML. Returns a friendly error message
 * (not structured errors) when an essential field is missing — the student page
 * shows it as a notice. `anonymous` DEFAULTS to `false` (the writing divergence).
 */
export function parseWriting(content: string): WritingParseResult {
  const parsed = parseActivityYaml(content, WRITING_NOUN);
  if (!parsed.ok) return parsed;
  const { root, llm } = parsed;

  const instructions = asString(root.instructions);
  if (!instructions) {
    return { ok: false, message: "This writing activity has no instructions for the assistant." };
  }

  return {
    ok: true,
    writing: {
      id: asString(root.id) ?? asString(root.name) ?? "writing",
      name: asString(root.name) ?? "writing",
      title: asString(root.title),
      description: asString(root.description),
      anonymous: asBool(root.anonymous, false),
      ...llm,
      instructions,
      // Carried through for `loadWriting` to render `instructions` against.
      fragmentBlock: readFragmentBlock(root),
      placeholder: asString(root.placeholder),
    },
  };
}

/**
 * The student-facing projection — strips every server-only field, above all the
 * teacher's `instructions` (fragment preamble included), the `fragmentBlock`, and the
 * `model`, before anything reaches the browser (it copies only the whitelisted public
 * fields below, so the server-only ones can never leak).
 */
export function toPublicWriting(writing: Writing): WritingPublic {
  return {
    title: writing.title,
    description: writing.description,
    placeholder: writing.placeholder,
  };
}
