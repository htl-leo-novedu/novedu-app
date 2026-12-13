import type { StorageFailure } from "@/lib/image-fs";
import { offersAudio } from "@/lib/quiz-types";
import type { Quiz } from "@/lib/quiz-yaml";
import {
  deleteRecording,
  hasRecording,
  readRecording,
  writeRecording,
} from "@/lib/speech/audio-cache";
import { SpeechError, synthesize } from "@/lib/speech/client";
import { type SpeechConfig, speechConfig } from "@/lib/speech/config";
import { billableCharacters, type SpeechInput, speechInput, speechKey } from "@/lib/speech/input";
import { recordError } from "@/lib/telemetry";
import { recordSpeechSynthesis } from "@/lib/usage-store";

// The recordings of a quiz's questions (docs/codes.md, "Quizzes"): which ones exist, and
// loading, generating and deleting one. The single definition behind the student and
// preview actions and the teacher API route.
//
// Callers authorize first and pass a quiz THEY loaded from a source they verified, plus a
// question id. Text, voices and file names always come from that quiz, never from the
// request. Only `generateAudio` can call Azure Speech, and only teacher callers use it.
//
// SERVER-ONLY. Must never gain "use server": it authorizes nothing.

const NO_AUDIO = "This question has no audio.";
const STORAGE_PROBLEM = "The audio storage is not available right now. Please try again later.";
const DISABLED = "Audio generation is switched off here.";
const MISCONFIGURED =
  "Audio generation is not set up correctly here. Please tell your Novedu administrator.";

/** Reports a storage problem for the operator; its detail names paths, never content. */
function reportStorage(op: string, { detail }: StorageFailure): void {
  console.error(`quiz audio: ${op} failed`, detail);
  recordError(new Error(`quiz audio: ${op} failed`), { op });
}

function speechOf(quiz: Quiz, questionId: string): { input: SpeechInput; key: string } | null {
  const comprehension = quiz.questions.find((q) => q.id === questionId)?.comprehension;
  if (!comprehension || !offersAudio(comprehension)) return null;
  const input = speechInput(comprehension);
  return { input, key: speechKey(input) };
}

export interface AudioQuestion {
  question: string;
  status: "cached" | "missing";
  /** Equal for questions that share one recording. Never leaves the server. */
  key: string;
}

/** Every question that offers audio, in the quiz's own order, with its cache state. */
export async function audioQuestions(
  quiz: Quiz,
): Promise<{ ok: true; questions: AudioQuestion[] } | { ok: false; message: string }> {
  const questions: AudioQuestion[] = [];
  for (const { id } of quiz.questions) {
    const speech = speechOf(quiz, id);
    if (!speech) continue;
    const found = await hasRecording(speech.key);
    if (!found.ok) {
      reportStorage("lookup", found);
      return { ok: false, message: STORAGE_PROBLEM };
    }
    questions.push({
      question: id,
      status: found.exists ? "cached" : "missing",
      key: speech.key,
    });
  }
  return { ok: true, questions };
}

export type LoadAudioResult =
  | { status: "ready"; audio: Uint8Array<ArrayBuffer> }
  | { status: "missing" }
  | { status: "error"; message: string };

/** The stored MP3 of one question. Never generates anything. */
export async function loadAudio(quiz: Quiz, questionId: string): Promise<LoadAudioResult> {
  const speech = speechOf(quiz, questionId);
  if (!speech) return { status: "error", message: NO_AUDIO };
  const read = await readRecording(speech.key);
  if (!read.ok) {
    reportStorage("read", read);
    return { status: "error", message: STORAGE_PROBLEM };
  }
  return read.audio ? { status: "ready", audio: read.audio } : { status: "missing" };
}

export type GenerateAudioResult =
  | { status: "cached" | "generated"; characters: number }
  | {
      status: "failed";
      reason: "no-audio" | "disabled" | "storage" | "speech";
      message: string;
    };

async function speak(
  config: Extract<SpeechConfig, { kind: "azure" | "fake" }>,
  input: SpeechInput,
): Promise<Uint8Array<ArrayBuffer>> {
  if (config.kind === "azure") return synthesize(config, input);
  const { fakeSynthesize } = await import("@/lib/speech/fake");
  return fakeSynthesize(input);
}

/**
 * Fills the gap for ONE question: reuses a recording that is already there, otherwise
 * synthesizes, meters and stores it. `characters` counts what this call was billed for.
 */
export async function generateAudio(quiz: Quiz, questionId: string): Promise<GenerateAudioResult> {
  const speech = speechOf(quiz, questionId);
  if (!speech) return { status: "failed", reason: "no-audio", message: NO_AUDIO };

  // A failed lookup must never lead to a paid synthesis.
  const found = await hasRecording(speech.key);
  if (!found.ok) {
    reportStorage("lookup", found);
    return { status: "failed", reason: "storage", message: STORAGE_PROBLEM };
  }
  if (found.exists) return { status: "cached", characters: 0 };

  const config = speechConfig();
  if (config.kind === "disabled" || config.kind === "invalid") {
    const message = config.kind === "disabled" ? DISABLED : MISCONFIGURED;
    return { status: "failed", reason: "disabled", message };
  }

  let audio: Uint8Array;
  try {
    audio = await speak(config, speech.input);
  } catch (error) {
    if (!(error instanceof SpeechError)) throw error;
    console.error("quiz audio: synthesis failed", error.reason);
    recordError(new Error("quiz audio: synthesis failed"), { reason: error.reason });
    return { status: "failed", reason: "speech", message: error.message };
  }

  // Azure has billed the text now, whatever happens to the file.
  const characters = billableCharacters(speech.input);
  const [written] = await Promise.all([
    writeRecording(speech.key, audio),
    recordSpeechSynthesis({ characters }),
  ]);
  if (!written.ok) {
    reportStorage("write", written);
    return { status: "failed", reason: "storage", message: STORAGE_PROBLEM };
  }
  return { status: "generated", characters };
}

/** Deletes the recording of one question, for every quiz that shares it. */
export async function deleteAudio(
  quiz: Quiz,
  questionId: string,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const speech = speechOf(quiz, questionId);
  if (!speech) return { ok: false, message: NO_AUDIO };
  const deleted = await deleteRecording(speech.key);
  if (deleted.ok) return { ok: true };
  reportStorage("delete", deleted);
  return {
    ok: false,
    message: "The recording could not be deleted. A student may be loading it. Please try again.",
  };
}
