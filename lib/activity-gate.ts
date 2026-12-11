import type { CodeModule } from "@/lib/code-modules/types";
import { type CodeEntry, type CodeRejection, checkCode } from "@/lib/code-store";
import { getSession } from "@/lib/session";

// The student-side gate every activity's server actions open with: the session user,
// then `checkCode()` on the stored code row (re-run on EVERY touch — AGENTS.md), then
// the code's module. Returns a ready-to-show message on any failure, from ONE neutral
// table shared with the CopilotKit runtime route, so a student sees the same words
// whichever activity they are in.
//
// SERVER-ONLY, deliberately WITHOUT `"use server"`: imported by the `"use server"`
// action files (and `lib/quiz-verify.ts`); with the directive, these exports would
// become public server-action endpoints. Touches the database.

/** What a student reads when their code is refused, per `checkCode` reason. */
export const CODE_REJECTION_MESSAGES: Record<CodeRejection, string> = {
  "unknown-code": "This code is not valid.",
  "not-started": "This activity's availability window has not started yet.",
  expired: "This activity's availability window has ended.",
  "lookup-failed": "Codes cannot be checked right now — try again in a moment.",
};

/** What a chat request hears when its thread token does not prove its thread. */
export const THREAD_REJECTION_MESSAGE =
  "This chat does not belong to your session — reload the page to start a new chat.";

/** What a chat request hears when its body is larger than any real turn. */
export const OVERSIZED_BODY_MESSAGE =
  "This message is too large to send. Try again with fewer or smaller photos.";

// Ceiling on a chat request body, shared by both chat routes (/api/copilotkit and
// /api/chat). The client caps what it SENDS (a normalized photo is at most
// `MAX_IMAGE_BYTES`, lib/answer-images.ts), but the client is never trusted and
// the browser may PICK a file several times larger than it may send, so the gap
// between the two is exactly where an unbounded POST would live. Sized to hold a
// turn's text plus a few base64-inlined photos with room to spare (base64
// inflates by a third); anything past it is not a student typing.
export const MAX_RUN_BODY_BYTES = 24 * 1024 * 1024;

/**
 * `true` when the request DECLARES a body larger than we will ever process.
 * Content-Length only — a cheap header check that rejects before the body is
 * read or parsed. A chunked request without the header falls through to the
 * route's own read (the new chat route caps the bytes it reads as well).
 */
export function declaresOversizedBody(req: Request): boolean {
  const declared = Number(req.headers.get("content-length"));
  return Number.isFinite(declared) && declared > MAX_RUN_BODY_BYTES;
}

export type StudentGate =
  | { ok: true; userId: string; entry: CodeEntry }
  | { ok: false; message: string };

/**
 * The session user (`novedu_user.id`) on a valid, in-window code of `module`, or the
 * message to show.
 */
export async function verifyStudentActivity(
  code: string,
  module: CodeModule,
): Promise<StudentGate> {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) return { ok: false, message: "Please sign in to continue." };

  const verification = await checkCode(code);
  if (!verification.ok) {
    return { ok: false, message: CODE_REJECTION_MESSAGES[verification.reason] };
  }
  if (verification.entry.module !== module) {
    return { ok: false, message: "This code is not for this activity." };
  }
  return { ok: true, userId, entry: verification.entry };
}
