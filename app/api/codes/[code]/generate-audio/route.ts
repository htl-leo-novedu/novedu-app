import { ApiAuthError, requireBearerTeacher } from "@/lib/api-auth";
import { readBoundedJson } from "@/lib/bounded-json";
import { getCode } from "@/lib/code-store";
import { loadQuiz } from "@/lib/quiz-fetch";
import type { Quiz } from "@/lib/quiz-yaml";
import { audioQuestions, type GenerateAudioResult, generateAudio } from "@/lib/speech/quiz-audio";
import { recordError } from "@/lib/telemetry";
import { authErrorResponse, json } from "../../../shared";

// CLI/API bearer route behind `codes generate-audio` (docs/api.md): the recordings of the
// published quiz of ONE code. Any teacher may use it, like the question preview, because
// recordings are shared. The quiz comes from the stored code's own URL, also before the
// code's window opens. Rides the existing `api/codes` exclusion in proxy.ts;
// requireBearerTeacher is the gate. NOT a checkCode() site: the caller is a teacher.
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 4096;

const FAILURE_STATUS: Record<Extract<GenerateAudioResult, { status: "failed" }>["reason"], number> =
  { "no-audio": 400, disabled: 503, storage: 503, speech: 502 };

type Context = { params: Promise<{ code: string }> };

async function quizOfCode(context: Context): Promise<Quiz | Response> {
  const entry = await getCode((await context.params).code);
  if (entry === undefined) {
    return json({ message: "The code could not be loaded right now. Try again in a moment." }, 503);
  }
  if (entry === null) return json({ message: "No code with that name." }, 404);
  if (entry.module !== "quiz") return json({ message: "This code is not for a quiz." }, 400);
  const loaded = await loadQuiz(entry.fileUrl);
  return loaded.ok ? loaded.quiz : json({ message: loaded.message }, 422);
}

/** Maps what went wrong to a response; auth failures stay generic. */
function failure(error: unknown): Response {
  if (error instanceof ApiAuthError) return authErrorResponse(error);
  recordError(error, { "novedu.area": "api-codes-audio" });
  return json({ message: "Internal server error" }, 500);
}

/**
 * Lists the questions that offer audio, in the quiz's order, as `cached` or `missing`.
 * Reads only: it never generates, writes or meters anything.
 */
export async function GET(request: Request, context: Context) {
  try {
    await requireBearerTeacher(request);
    const quiz = await quizOfCode(context);
    if (quiz instanceof Response) return quiz;
    const states = await audioQuestions(quiz);
    if (!states.ok) return json({ message: states.message }, 503);
    return json(
      { results: states.questions.map(({ question, status }) => ({ question, status })) },
      200,
    );
  } catch (error) {
    return failure(error);
  }
}

/**
 * Fills the gap for one question, body `{ "question": "<id>" }`. Answers with
 * `cached` (0 characters) or `generated` and the estimated billable characters.
 */
export async function POST(request: Request, context: Context) {
  try {
    await requireBearerTeacher(request);
    const body = await readBoundedJson(request, MAX_BODY_BYTES);
    if (!body.ok) return json({ message: body.message }, body.status);
    const { question, ...rest } = body.value;
    if (typeof question !== "string" || question === "" || Object.keys(rest).length > 0) {
      return json({ message: 'The request body must be {"question": "<id>"}.' }, 400);
    }
    const quiz = await quizOfCode(context);
    if (quiz instanceof Response) return quiz;
    if (!quiz.questions.some((q) => q.id === question)) {
      return json({ message: `This quiz has no question "${question}".` }, 400);
    }
    const result = await generateAudio(quiz, question);
    return result.status === "failed"
      ? json({ message: result.message }, FAILURE_STATUS[result.reason])
      : json({ question, ...result }, 200);
  } catch (error) {
    return failure(error);
  }
}
