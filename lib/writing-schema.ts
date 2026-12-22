// Zod schema for the writing YAML document — the strict AUTHORING gate, the writing
// counterpart to `lib/tutors/schemas.ts`. Every object uses `z.strictObject` so a
// typo (`instuctions:`, `anonymouss:`) surfaces as a schema error instead of being
// silently dropped. This describes the YAML DOCUMENT shape (nested `llm.model`),
// distinct from the flattened `Writing` runtime interface in `lib/writing-yaml.ts`
// — they are kept in sync by hand.
//
// Authoring stays deliberately STRICTER than the lenient runtime `parseWriting`:
// nothing is coerced. The runtime parser exists so a student never hits a hard
// crash; this gate exists so a teacher never SAVES a structurally broken activity.
//
// Teacher-facing prose lives in inline `.meta({ description })`; the generator
// (`lib/schema-gen`) emits it into `activities/writings/writing-yaml.schema.json`.
// The reused `llm` sub-schema carries `.meta({ id })` so it becomes a named `$def`.

import { z } from "zod";
import { providerSchema, reasoningLevelSchema, withDefaultProvider } from "@/lib/llm/provider";
import { FragmentFileRefSchema, TextFileRefSchema } from "@/lib/prompt-fragments";

export const WritingYamlSchema = z.strictObject({
  id: z
    .string()
    .min(1)
    .meta({ description: "Short machine-readable activity id, e.g. human-animal-short-story." }),
  name: z
    .string()
    .optional()
    .meta({ description: "Optional human-readable title (used as a label)." }),
  // Student-facing heading and text above the editor (both optional).
  title: z.string().optional().meta({
    description: "Optional heading shown to students above the editor.",
  }),
  description: z.string().optional().meta({
    description:
      "Optional text shown to students below the heading (Markdown). States the writing task.",
  }),
  // Privacy: writing DIVERGES — it defaults `anonymous: false` (attributed), since
  // review and the Save feature need to know whose text it is. `anonymous: true`
  // makes the activity ephemeral and disables saving.
  anonymous: z.boolean().optional().meta({
    default: false,
    description:
      "Writing DIVERGES: it defaults to false (attributed), because review and the Save feature need to know whose text it is. Set to true for ephemeral, unattributed writing — which also disables saving.",
  }),
  // `provider` selects which LLM endpoint serves `model` (default OpenRouter), and
  // `reasoning` optionally pins a reasoning model's effort level (absent ⇒ the
  // parameter is not sent).
  llm: z
    .strictObject({
      model: z.string().min(1).meta({ description: "The model that drives the feedback chat." }),
      provider: providerSchema,
      reasoning: reasoningLevelSchema,
    })
    .meta({ id: "llm", description: "The model and provider that back the writing coach." })
    .transform(withDefaultProvider),
  // Optional document-level prompt-fragment libraries (the tutor `prompt` shape
  // flattened to the root). WHICH fragments are used is expressed by inline
  // `{{fragment "alias.id" …}}` markers inside `instructions` below, which is rendered
  // as the host template at load (see `lib/writing-fetch.ts`).
  fragment_files: z.array(FragmentFileRefSchema).default([]).meta({
    description: "Optional fragment libraries this activity pulls shared prompt fragments from.",
  }),
  // Optional plain-text files embedded verbatim into `instructions` via inline
  // `{{file "alias"}}` markers (the tutor `prompt.text_files` shape at the root).
  text_files: z.array(TextFileRefSchema).default([]).meta({
    description:
      'Optional plain-text files (markdown / source) embedded verbatim into instructions via {{file "alias"}} markers.',
  }),
  // The writing coach's system prompt. SERVER-ONLY; required.
  instructions: z.string().min(1).meta({
    description:
      'The writing coach\'s system prompt. SERVER-ONLY: never sent to the browser, so it may describe the assessment criteria and coaching strategy. When any fragment_files or text_files are declared it is a Handlebars template: place fragments inline with {{fragment "alias.id" …}} and embed text files with {{file "alias"}} (optionally {{file "alias" from=10 to=40}} for a line range; escape a literal {{ as \\{{).',
  }),
  // Optional starter text prefilled into the editor.
  placeholder: z.string().optional().meta({
    description: "Optional starter text prefilled into the editor. Empty for a blank page.",
  }),
});
export type WritingYaml = z.infer<typeof WritingYamlSchema>;
