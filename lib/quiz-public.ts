import { resolveImageRef } from "@/lib/image-resolve";
import type { ResolvedQuiz, ResolvedQuizQuestion } from "@/lib/quiz-types";
import { type Quiz, toPublicQuiz } from "@/lib/quiz-yaml";

// The browser's view of a loaded quiz, for the student page and the teacher's question
// preview: the student projection (`toPublicQuiz`) with every content image resolved to
// a URL. A hosted image becomes the app's own byte URL for its active version.
//
// SERVER-ONLY: reads the image store.

/**
 * `missingImages` lists the questions whose image reference names no existing image.
 * Students see such a question without its image; the preview tells the teacher.
 */
export async function resolvePublicQuiz(
  quiz: Quiz,
  fileUrl: string,
): Promise<{ quiz: ResolvedQuiz; missingImages: string[] }> {
  const publicQuiz = toPublicQuiz(quiz);
  const missingImages: string[] = [];
  const questions: ResolvedQuizQuestion[] = await Promise.all(
    publicQuiz.questions.map(async ({ image, ...rest }) => {
      const resolved = await resolveImageRef(image, fileUrl);
      if (image && !resolved) missingImages.push(rest.id);
      return resolved ? { ...rest, image: resolved } : rest;
    }),
  );
  return { quiz: { ...publicQuiz, questions }, missingImages };
}
