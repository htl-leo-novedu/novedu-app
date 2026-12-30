import { handleChatStream } from "@mastra/ai-sdk";
import { createUIMessageStreamResponse, type UIMessageChunk } from "ai";
import { after } from "next/server";
import { mastra } from "@/app/mastra";
import {
  CODE_REJECTION_MESSAGES,
  declaresOversizedBody,
  MAX_RUN_BODY_BYTES,
  OVERSIZED_BODY_MESSAGE,
  THREAD_REJECTION_MESSAGE,
} from "@/lib/activity-gate";
import { readBoundedJson } from "@/lib/bounded-json";
import { storedMessagePlace } from "@/lib/chat-history";
import { CHAT_FAILURE_TEXT, CHAT_UNREADABLE_MESSAGE, parseChatRequest } from "@/lib/chat-request";
import { codeModules } from "@/lib/code-modules/registry";
import { checkCode } from "@/lib/code-store";
import { WRITING_DRAFT } from "@/lib/llm-context";
import { liveMedia, mediaEnabled } from "@/lib/media-generation";
import { RUNTIME_CODE_HEADER, RUNTIME_THREAD_TOKEN_HEADER } from "@/lib/runtime-headers";
import { getSession } from "@/lib/session";
import { effectiveTeacherForSession } from "@/lib/student-mode";
import { recordError } from "@/lib/telemetry";
import { getThreadTokenSecret, THREAD_ID_PATTERN, verifyThreadToken } from "@/lib/thread-token";
import { TUTOR_RESPONSE_STYLE_TITLES, type TutorResponseStyle } from "@/lib/tutor-response-style";
import { MEDIA_BINDING } from "@/lib/tutor-tools/media";
import { setUsageContext } from "@/lib/usage-context-keys";
import { recordUserMessage } from "@/lib/usage-store";
import { recordUserChat } from "@/lib/user-chat-store";

// The chat's backend (docs/chat.md): Mastra natively through the AI SDK's UI
// message stream, for every module that has a chat agent. A cookie-session route.
// Per request, in this order:
//
//  1. AUTHENTICATION — a session is required (401).
//  2. SIZE — a declared body over `MAX_RUN_BODY_BYTES` is a 413 before the body is
//     read; the bounded read below enforces the same cap on a chunked body.
//  3. ACCESS — the `x-code` header through `checkCode()` (403), and the code's
//     module must have a chat agent (404).
//  4. THREAD OWNERSHIP — the `x-thread-token` HMAC over (code, session user,
//     threadId), threadId from the body (403). Mastra binds no thread to a
//     resource on its own, so this token is what keeps one student's thread from
//     another (lib/thread-token.ts).
//  5. AGENT — only the module's own agent, `codeModules[module].runtime.agentId`.
//     The route never takes an agent id from the client, so the internal agents
//     (`quizEvaluator`, `evalJudge`, `evalTutor`) are unreachable here.
//  6. BODY — validated, never forwarded (lib/chat-request.ts): `params` below is
//     built from the one user message plus server-owned values only.
//  7. MESSAGE ID — the browser picks it and Mastra stores the message under it
//     with an upsert that would move an existing row into this thread, so an id
//     stored anywhere but as a user message of this thread is refused (400).
//     The same lookup tells a retry from a new message (`storedMessagePlace`).
//
// Past the gate the route makes ONE role-dependent choice: `sendReasoning` is true
// only when `effectiveTeacherForSession()` proves an effective teacher (any error:
// false, so it fails closed; view-as-student gets a student's stream).
//
// No `abortSignal` on purpose: a reload, a closed tab or a dropped connection
// does not stop the run. The UI stream's `execute` loop reads Mastra's stream on
// its own, so the reply is stored once and metered even when the response body is
// cancelled. Aborting would store the text before a tool call twice and lose the
// run's usage (docs/chat.md, "The route").

/** Identifiers and counts only: a stream error's text may quote the request. */
function reportStreamError(error: unknown, module: string): void {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  recordError(new Error("Chat stream reported an error"), {
    "novedu.area": "chat-run",
    "novedu.module": module,
    "novedu.chat.failure": "stream-error",
    ...(typeof code === "string" && code ? { "novedu.chat.run_error_code": code } : {}),
    ...(typeof message === "string"
      ? { "novedu.chat.run_error_message_length": message.length }
      : {}),
  });
}

/**
 * Drops provider routing metadata and adds the tutor style preview to the first
 * text delta. Tool calls, blocked messages and stored model replies get no preview.
 */
function publicChatChunks(responseStyle?: TutorResponseStyle) {
  let intro = responseStyle
    ? `You selected ${TUTOR_RESPONSE_STYLE_TITLES[responseStyle]}.\n\n`
    : "";
  return new TransformStream<UIMessageChunk, UIMessageChunk>({
    transform(chunk, controller) {
      const { providerMetadata: _dropped, ...publicChunk } = chunk as UIMessageChunk & {
        providerMetadata?: unknown;
      };
      if (intro && publicChunk.type === "text-delta" && publicChunk.delta) {
        controller.enqueue({ ...publicChunk, delta: intro + publicChunk.delta });
        intro = "";
        return;
      }
      controller.enqueue(publicChunk);
    },
  });
}

export async function POST(req: Request): Promise<Response> {
  const session = await getSession();
  const userId = session?.user?.id;
  if (!userId) {
    return Response.json({ error: "Authentication required" }, { status: 401 });
  }

  if (declaresOversizedBody(req)) {
    return Response.json({ error: OVERSIZED_BODY_MESSAGE }, { status: 413 });
  }

  const code = req.headers.get(RUNTIME_CODE_HEADER) ?? "";
  const verification = await checkCode(code);
  if (!verification.ok) {
    return Response.json({ error: CODE_REJECTION_MESSAGES[verification.reason] }, { status: 403 });
  }
  const { entry } = verification;
  const runtime = codeModules[entry.module].runtime;
  if (!runtime) {
    return Response.json({ error: "Not found" }, { status: 404 });
  }

  const read = await readBoundedJson(req, MAX_RUN_BODY_BYTES);
  if (!read.ok) {
    return read.status === 413
      ? Response.json({ error: OVERSIZED_BODY_MESSAGE }, { status: 413 })
      : Response.json({ error: CHAT_UNREADABLE_MESSAGE }, { status: 400 });
  }

  // Ownership first, on the threadId alone, so a stranger's request learns
  // nothing about which body shapes the route accepts.
  const threadId = read.value.threadId;
  if (
    typeof threadId !== "string" ||
    !THREAD_ID_PATTERN.test(threadId) ||
    !verifyThreadToken(
      req.headers.get(RUNTIME_THREAD_TOKEN_HEADER),
      { code, userId, threadId },
      getThreadTokenSecret(),
    )
  ) {
    return Response.json({ error: THREAD_REJECTION_MESSAGE }, { status: 403 });
  }

  const request = parseChatRequest(read.value);
  if (!request || (request.responseStyle && entry.module !== "tutor")) {
    return Response.json({ error: CHAT_UNREADABLE_MESSAGE }, { status: 400 });
  }

  const [built, showReasoning, place] = await Promise.all([
    runtime.buildRequestContext(entry),
    effectiveTeacherForSession(session).catch(() => false),
    storedMessagePlace(request.messages[0].id, threadId),
  ]);
  if (!built.ok) {
    return Response.json({ error: built.message }, { status: built.status });
  }
  if (place === undefined) {
    return Response.json({ error: CHAT_FAILURE_TEXT }, { status: 500 });
  }
  if (place === "taken") {
    return Response.json({ error: CHAT_UNREADABLE_MESSAGE }, { status: 400 });
  }
  // Usage attribution: app/mastra/usage-exporter.ts reads these keys off every span.
  setUsageContext(built.context, { code, userId, module: entry.module });

  // What a module's tools read beside the messages: the podcast binding of a tutor
  // and the student's current draft of a writing activity.
  if (entry.module === "tutor" && mediaEnabled()) {
    built.context.set(MEDIA_BINDING, liveMedia(userId));
  }
  if (entry.module === "writing") {
    built.context.set(WRITING_DRAFT, request.draft ?? "");
  }

  let response: Response;
  try {
    const stream = await handleChatStream({
      mastra,
      agentId: runtime.agentId,
      version: "v6",
      // Built here, never spread from the body (see the header and
      // lib/chat-request.ts). The code is the memory resource.
      params: {
        messages: request.messages,
        trigger: request.trigger,
        memory: { thread: threadId, resource: code },
        requestContext: built.context,
      },
      sendReasoning: showReasoning,
      sendSources: false,
      includeSubAgentMetadata: false,
      onError: (error) => {
        reportStreamError(error, entry.module);
        return CHAT_FAILURE_TEXT;
      },
    });
    response = createUIMessageStreamResponse({
      stream: stream.pipeThrough(publicChatChunks(request.responseStyle)),
    });
  } catch (error) {
    reportStreamError(error, entry.module);
    return Response.json({ error: CHAT_FAILURE_TEXT }, { status: 500 });
  }

  // Attribution after the run started. recordUserChat dedupes per thread and skips
  // anonymous activities; a retry re-sends a stored message, so only a message
  // stored nowhere yet counts towards the user's message usage, whatever the
  // client's `trigger` says.
  after(() =>
    recordUserChat(code, threadId, userId, entry.fileUrl, codeModules[entry.module].fileKind),
  );
  if (place === "new") {
    after(() => recordUserMessage({ code, module: entry.module, userId }));
  }

  return response;
}
