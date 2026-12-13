"use server";

import { parseActivityUrl } from "@/lib/code-store";
import { loadQuiz } from "@/lib/quiz-fetch";
import type { Quiz } from "@/lib/quiz-yaml";
import {
  deleteAudio,
  type GenerateAudioResult,
  generateAudio,
  type LoadAudioResult,
  loadAudio,
} from "@/lib/speech/quiz-audio";
import { requireTeacherUserId } from "@/lib/student-mode";

// The audio actions of Preview Quiz Questions (app/files/preview, docs/files.md). Each
// call checks the teacher before anything else, then the source URL, and loads the quiz
// again, so text, voices and file names always come from the server's own read. Any
// teacher may prepare or delete the recordings of any quiz; recordings are shared.

interface PreviewQuestion {
  /** The quiz's source URL, as on the preview page. */
  url: string;
  questionId: string;
}

async function loadForTeacher(
  input: PreviewQuestion,
): Promise<{ ok: true; quiz: Quiz } | { ok: false; message: string }> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return { ok: false, message: "This operation requires a teacher account." };
  const source = parseActivityUrl(input.url);
  if (!source.ok) return source;
  return loadQuiz(source.url);
}

/** The stored recording for the preview's player. Never generates one. */
export async function loadPreviewAudio(input: PreviewQuestion): Promise<LoadAudioResult> {
  const loaded = await loadForTeacher(input);
  if (!loaded.ok) return { status: "error", message: loaded.message };
  return loadAudio(loaded.quiz, input.questionId);
}

export type GeneratePreviewAudioResult = { ok: true } | { ok: false; message: string };

/** Generates one missing recording, or finds it already there. */
export async function generatePreviewAudio(
  input: PreviewQuestion,
): Promise<GeneratePreviewAudioResult> {
  const loaded = await loadForTeacher(input);
  if (!loaded.ok) return { ok: false, message: loaded.message };
  const result: GenerateAudioResult = await generateAudio(loaded.quiz, input.questionId);
  return result.status === "failed" ? { ok: false, message: result.message } : { ok: true };
}

/** Deletes the recording for every quiz that shares it. */
export async function deletePreviewAudio(
  input: PreviewQuestion,
): Promise<{ ok: true } | { ok: false; message: string }> {
  const loaded = await loadForTeacher(input);
  if (!loaded.ok) return { ok: false, message: loaded.message };
  return deleteAudio(loaded.quiz, input.questionId);
}
