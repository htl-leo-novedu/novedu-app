"use server";

import { verifyStudentActivity } from "@/lib/activity-gate";
import { loadQuiz } from "@/lib/quiz-fetch";
import { type LoadAudioResult, loadAudio } from "@/lib/speech/quiz-audio";
import { getThreadTokenSecret, THREAD_ID_PATTERN, verifyThreadToken } from "@/lib/thread-token";

// The student's Play button (docs/codes.md, "Quizzes"): returns the stored recording of
// one question of the code's own quiz. It never generates audio and never calls Azure
// Speech; a missing recording is reported as missing.

/**
 * Checks on every call: the session, the stored and open quiz code, and the thread token
 * that the page minted for exactly this code and user. The quiz URL comes from the code,
 * the recording from the quiz, so the request names neither a source nor a file.
 */
export async function loadQuizAudio(input: {
  code: string;
  threadId: string;
  threadToken: string;
  questionId: string;
}): Promise<LoadAudioResult> {
  const gate = await verifyStudentActivity(input.code, "quiz");
  if (!gate.ok) return { status: "error", message: gate.message };
  if (
    typeof input.threadId !== "string" ||
    !THREAD_ID_PATTERN.test(input.threadId) ||
    !verifyThreadToken(
      input.threadToken,
      { code: input.code, userId: gate.userId, threadId: input.threadId },
      getThreadTokenSecret(),
    )
  ) {
    return { status: "error", message: "Please reload the page to play the audio." };
  }

  const loaded = await loadQuiz(gate.entry.fileUrl);
  if (!loaded.ok) return { status: "error", message: loaded.message };
  return loadAudio(loaded.quiz, input.questionId);
}
