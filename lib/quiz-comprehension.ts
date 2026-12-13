import { z } from "zod";
import { COMPREHENSION_MODES, type MaterialTurn, offersAudio } from "@/lib/quiz-types";

// The COMPREHENSION block of a quiz question: a passage or a dialogue students listen
// to or read before they reveal the question (docs/codes.md, "Quizzes"). This is the
// ONE definition of its rules: the strict authoring schema embeds it
// (`lib/quiz-schema.ts`), and the lenient runtime parser runs the same schema
// (`lib/quiz-yaml.ts`), because a half-read block would show students the wrong
// material.
//
// The rules a JSON Schema cannot express (exactly one of text/dialogue, voices only for
// audio, declared speakers, the spoken length) sit in `superRefine`, so every consumer
// reports them with a field path like any other schema issue. Whether a voice EXISTS is
// not checked here: Azure answers that when a teacher generates the recording.
//
// PURE / CLI-safe: zod only. The mode names and the two mode checks live in the client-safe
// `lib/quiz-types.ts`, so the quiz runner does not pull zod into the browser.

/** Spoken text per question, in Unicode code points, summed over all turns. */
export const MAX_SPOKEN_CODE_POINTS = 3000;
/** Azure Speech accepts at most this many `<voice>` tags in one request. */
export const MAX_SPOKEN_TURNS = 50;

const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;
const VOICE_PATTERN = /^[a-z]{2,3}(-[A-Z][a-z]{3})?-([A-Z]{2}|[0-9]{3})-[A-Z][A-Za-z0-9]*$/;
// XML 1.0 cannot carry these, not even escaped, so they could never be spoken.
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point.
const UNSPEAKABLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/;

const MaterialTextSchema = z
  .string()
  .refine((text) => text.trim() !== "", { message: "Must not be blank" })
  .refine((text) => !UNSPEAKABLE.test(text), { message: "Must not contain control characters" });

const VoiceSchema = z
  .string()
  .regex(VOICE_PATTERN, {
    message: "Must be a short voice ID such as de-DE-Mia, without a model suffix or SSML",
  })
  .meta({
    pattern: VOICE_PATTERN.source,
    description:
      "Short Azure voice ID, for example de-DE-Mia. The language part must match the language field. Novedu adds the model suffix. Azure checks whether the voice exists when a recording is generated.",
  });

const DialogueTurnSchema = z
  .strictObject({
    speaker: z
      .string()
      .refine((name) => name.trim() !== "", { message: "Must not be blank" })
      .meta({
        description:
          "Who speaks. Shown as a label in the transcript and never spoken. When the dialogue offers audio, the name must be declared under speakers.",
      }),
    text: MaterialTextSchema.meta({ description: "What the speaker says, as plain text." }),
  })
  .meta({ id: "dialogueTurn", description: "One turn of the dialogue." });

export const ComprehensionSchema = z
  .strictObject({
    modes: z
      .array(
        z.enum(COMPREHENSION_MODES).meta({
          description: "listen: audio only. read: text only. both: audio with the text next to it.",
        }),
      )
      .min(1, { message: "List at least one mode" })
      .meta({
        description:
          "How students may take in the material. They start in the first mode and can switch between the listed ones. List each mode once.",
      }),
    language: z
      .string()
      .regex(LANGUAGE_PATTERN, { message: "Must be a language tag such as de-DE" })
      .meta({
        pattern: LANGUAGE_PATTERN.source,
        description: "Language tag of the material, for example de-DE.",
      }),
    text: MaterialTextSchema.optional().meta({
      description:
        "A passage with one speaker, as plain text. Use either text or dialogue. {{…}} markers are not replaced here.",
    }),
    voice: VoiceSchema.optional().meta({
      description:
        "The voice that speaks the passage, for example de-DE-Mia. Required for text with the listen or both mode, otherwise omit it.",
    }),
    speakers: z.record(z.string(), VoiceSchema).optional().meta({
      description:
        "The voice of each speaker, for example Mia: de-DE-Mia. Required for a dialogue with the listen or both mode, otherwise omit it.",
    }),
    dialogue: z
      .array(DialogueTurnSchema)
      .min(1, { message: "Needs at least one turn" })
      .optional()
      .meta({
        description:
          "A conversation as an ordered list of turns. Use either text or dialogue. {{…}} markers are not replaced here.",
      }),
  })
  .superRefine((value, ctx) => {
    const report = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });

    if (new Set(value.modes).size !== value.modes.length) {
      report(["modes"], "List each mode only once");
    }
    if (value.text !== undefined && value.dialogue !== undefined) {
      report(["dialogue"], "Use either text or dialogue, not both");
      return;
    }
    if (value.text === undefined && value.dialogue === undefined) {
      report([], "Needs either text or dialogue");
      return;
    }
    if (value.text !== undefined && value.speakers !== undefined) {
      report(["speakers"], "speakers belongs to a dialogue. Use voice for a passage");
    }
    if (value.dialogue !== undefined && value.voice !== undefined) {
      report(["voice"], "voice belongs to a passage. Use speakers for a dialogue");
    }

    // Without a mode there is nothing to check the voices against.
    if (value.modes.length === 0) return;
    if (!offersAudio(value)) {
      if (value.voice !== undefined) report(["voice"], "Omit voice when read is the only mode");
      if (value.speakers !== undefined) {
        report(["speakers"], "Omit speakers when read is the only mode");
      }
      return;
    }

    const checkVoice = (path: string[], voice: string) => {
      // A malformed language or voice already has its own issue.
      if (!LANGUAGE_PATTERN.test(value.language) || !VOICE_PATTERN.test(voice)) return;
      if (!voice.startsWith(`${value.language}-`)) {
        report(path, `The voice ${voice} does not match the language ${value.language}`);
      }
    };
    if (value.text !== undefined) {
      if (value.voice === undefined) report(["voice"], "Required for the listen and both modes");
      else checkVoice(["voice"], value.voice);
    }
    if (value.dialogue !== undefined) {
      const speakers = value.speakers;
      if (speakers === undefined) {
        report(["speakers"], "Required for the listen and both modes");
      } else {
        for (const [name, voice] of Object.entries(speakers)) checkVoice(["speakers", name], voice);
        value.dialogue.forEach((turn, i) => {
          if (!Object.hasOwn(speakers, turn.speaker)) {
            report(
              ["dialogue", i, "speaker"],
              `The speaker "${turn.speaker}" is not declared under speakers`,
            );
          }
        });
      }
      if (value.dialogue.length > MAX_SPOKEN_TURNS) {
        report(["dialogue"], `A dialogue with audio can have at most ${MAX_SPOKEN_TURNS} turns`);
      }
    }
    const spoken = materialTurns(value).reduce((sum, turn) => sum + codePoints(turn.text), 0);
    if (spoken > MAX_SPOKEN_CODE_POINTS) {
      report(
        [value.text !== undefined ? "text" : "dialogue"],
        `The spoken text has ${spoken} characters. At most ${MAX_SPOKEN_CODE_POINTS} are allowed per question`,
      );
    }
  })
  .meta({
    id: "comprehension",
    description:
      "Material students listen to or read before they reveal the question: a passage (text) or a conversation (dialogue).",
  });

/** A valid comprehension block, as authored. Carries the transcript and the voices. */
export type Comprehension = z.infer<typeof ComprehensionSchema>;

/** The material in order, each text without its surrounding white space. */
export function materialTurns(material: Pick<Comprehension, "text" | "dialogue">): MaterialTurn[] {
  if (material.dialogue) {
    return material.dialogue.map(({ speaker, text }) => ({ speaker, text: text.trim() }));
  }
  return [{ text: (material.text ?? "").trim() }];
}

/** The material as the grader and the discussion chat read it: plain text or labelled turns. */
export function materialText(material: Pick<Comprehension, "text" | "dialogue">): string {
  return materialTurns(material)
    .map((turn) => (turn.speaker === undefined ? turn.text : `${turn.speaker}: ${turn.text}`))
    .join("\n");
}

/** Length in Unicode code points, which is what Azure Speech counts. */
export function codePoints(text: string): number {
  return [...text].length;
}
