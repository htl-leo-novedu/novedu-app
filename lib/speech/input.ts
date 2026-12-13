import { createHash } from "node:crypto";
import { type Comprehension, materialTurns } from "@/lib/quiz-comprehension";
import { SPEECH_MODEL } from "@/lib/speech/config";

// What is spoken for one comprehension question, and the two things derived from it: the
// cache key of the recording and the SSML sent to Azure Speech.
//
// The key covers exactly what changes the sound: language, ordered text, voices with the
// model suffix and the output format. It leaves out the quiz, the question, the rubric,
// the modes and the speaker labels, so identical speech shares one recording everywhere.
// It never depends on the stage's settings: with generation switched off the same
// question must still find its recording.
//
// SERVER-ONLY (node:crypto), no I/O.

export const SPEECH_OUTPUT_FORMAT = "audio-24khz-48kbitrate-mono-mp3";

export interface SpeechInput {
  language: string;
  /** In speaking order; `voice` is the full Azure voice name. */
  segments: { voice: string; text: string }[];
}

/** The spoken form of a question that offers audio (`offersAudio`). */
export function speechInput(comprehension: Comprehension): SpeechInput {
  return {
    language: comprehension.language,
    segments: materialTurns(comprehension).map(({ speaker, text }) => {
      const voice = speaker === undefined ? comprehension.voice : comprehension.speakers?.[speaker];
      // The schema guarantees a voice for every turn of a question with audio.
      if (!voice) throw new Error("speechInput: the question has no voice for its audio");
      return { voice: `${voice}:${SPEECH_MODEL}`, text };
    }),
  };
}

/** Names the recording in the cache. Changing anything here orphans every recording. */
export function speechKey(input: SpeechInput): string {
  const canonical = JSON.stringify([
    SPEECH_OUTPUT_FORMAT,
    input.language,
    input.segments.map(({ voice, text }) => [voice, text]),
  ]);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

const XML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&apos;",
};

function escapeXml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => XML_ESCAPES[char] ?? char);
}

export function buildSsml(input: SpeechInput): string {
  const voices = input.segments
    .map(({ voice, text }) => `<voice name="${escapeXml(voice)}">${escapeXml(text)}</voice>`)
    .join("");
  return `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="${escapeXml(input.language)}">${voices}</speak>`;
}

/**
 * Azure's billing rule, applied locally because the REST answer carries no count: every
 * Unicode character of the text, Han characters twice. The SSML has no other tags than
 * `<speak>` and `<voice>`, which are free.
 */
export function billableCharacters(input: SpeechInput): number {
  let count = 0;
  for (const { text } of input.segments) {
    for (const char of text) count += /\p{Script=Han}/u.test(char) ? 2 : 1;
  }
  return count;
}
