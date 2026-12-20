import { failJson, performApiRequest, printJson } from "./api";

// `codes generate-audio`: the recordings of a published quiz's comprehension questions,
// over GET/POST /api/codes/<code>/generate-audio (docs/api.md). One GET finds the gaps,
// then one POST per question, one after the other. A question that fails does not stop
// the rest; a rejected sign-in does, because no later request can succeed.
//
// The server decides what a question id means and what is missing. This file only walks
// the list and reports every outcome in one `results` array: on stdout when all of them
// worked (exit 0), on stderr otherwise (exit 1), partial results included.

export interface GenerateAudioOptions {
  server?: string;
  dryRun?: boolean;
  question?: string[];
}

type AudioOutcome =
  | { question: string; status: "generated" | "cached"; characters: number }
  | { question: string; status: "failed"; message: string };

const UNEXPECTED = "The server sent an unexpected answer.";

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

/** The questions of a GET answer, or null when it is not one. */
function listedQuestions(payload: unknown): { question: string; status: string }[] | null {
  if (!isObject(payload) || !Array.isArray(payload.results)) return null;
  const questions: { question: string; status: string }[] = [];
  for (const entry of payload.results) {
    if (!isObject(entry) || typeof entry.question !== "string") return null;
    if (entry.status !== "cached" && entry.status !== "missing") return null;
    questions.push({ question: entry.question, status: entry.status });
  }
  return questions;
}

function outcomeOf(question: string, payload: unknown): AudioOutcome {
  if (
    isObject(payload) &&
    (payload.status === "generated" || payload.status === "cached") &&
    typeof payload.characters === "number"
  ) {
    return { question, status: payload.status, characters: payload.characters };
  }
  return { question, status: "failed", message: UNEXPECTED };
}

export async function runGenerateAudio(code: string, options: GenerateAudioOptions): Promise<void> {
  const path = `/api/codes/${encodeURIComponent(code)}/generate-audio`;

  // Either the ids the teacher named, or everything the server reports as missing.
  let plan: { question: string; status: string }[];
  if (options.question?.length) {
    plan = options.question.map((question) => ({ question, status: "missing" }));
  } else {
    const listed = await performApiRequest({ server: options.server, path });
    if (!listed.ok) return; // already reported as JSON on stderr, exit 1
    const questions = listedQuestions(listed.payload);
    if (!questions) {
      failJson({ message: UNEXPECTED });
      return;
    }
    if (options.dryRun) {
      printJson(listed.payload);
      return;
    }
    plan = questions;
  }

  const results: AudioOutcome[] = [];
  let stopped: string | undefined;
  for (const { question, status } of plan) {
    if (status === "cached") {
      results.push({ question, status, characters: 0 });
      continue;
    }
    const response = await performApiRequest({
      server: options.server,
      path,
      method: "POST",
      body: { question },
      quiet: true,
    });
    if (response.ok) {
      results.push(outcomeOf(question, response.payload));
      continue;
    }
    const message =
      isObject(response.error) && typeof response.error.message === "string"
        ? response.error.message
        : UNEXPECTED;
    results.push({ question, status: "failed", message });
    if (response.authFailed) {
      stopped = message;
      break;
    }
  }

  if (results.some((result) => result.status === "failed")) {
    failJson({ ...(stopped === undefined ? {} : { message: stopped }), results });
  } else {
    printJson({ results });
  }
}
