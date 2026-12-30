import { z } from "zod";
import { MAX_IMAGE_BYTES, MAX_IMAGES_PER_ANSWER } from "@/lib/answer-images";
import { THREAD_ID_PATTERN } from "@/lib/thread-token";
import { isTutorResponseStyle, type TutorResponseStyle } from "@/lib/tutor-response-style";

// The body rule of `POST /api/chat` (docs/chat.md, "The route"). The body is
// VALIDATED and never forwarded: `handleChatStream()` passes every `params` field
// it does not consume straight to `agent.stream()` as execution options, so a
// spread body would let a client replace the system prompt (`instructions`,
// `system`), the memory scope (`memory`), the tool choice, the run id or resume
// data. Messages are just as dangerous: a client-sent `assistant` message is
// stored as a tutor reply, a `system` message makes `handleChatStream()` throw,
// and a `file` part with an `http(s)://` URL makes the provider adapter fetch that
// URL from the server.
//
// So the route accepts exactly these fields and one message:
//
// - `threadId`: the thread the `x-thread-token` header must prove (checked by the
//   route, the pattern here only bounds it);
// - `trigger`: `submit-message` or `regenerate-message` (a retry re-sends the
//   stored user message by its id; Mastra keeps its stored copy);
// - `messages`: exactly ONE message, role `user`, whose parts are text or a
//   photo: a `file` part with `mediaType` `image/jpeg` or `image/png` and a
//   `data:` URL of that same type, at most `MAX_IMAGE_BYTES` decoded and at most
//   `MAX_IMAGES_PER_ANSWER` per message. Every object is strict: an unknown key
//   anywhere is a 400;
// - `draft`, optional: the text in the writing editor at the moment of sending. The
//   route hands it only to the writing agent's `getCurrentText` tool.
// - `responseStyle`, optional: a tutor style ID used only to label the outgoing reply.
//
// The route builds `handleChatStream()`'s `params` from the result plus its own
// server-owned values.
//
// Pure: no I/O, no server-only imports, so the unit test runs it directly.

/** The text a failed turn shows in the browser: fixed, so no provider detail leaks. */
export const CHAT_FAILURE_TEXT = "The reply could not be completed.";

/** The 400 for a body outside the rule. */
export const CHAT_UNREADABLE_MESSAGE = "This message could not be read.";

/** The id `useChat` gives a message, or the stored id a retry re-sends. */
const MESSAGE_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

const IMAGE_DATA_URL = /^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/]*={0,2})$/;

/** Decoded byte size of a base64 payload (3 bytes per 4 chars, minus padding). */
function base64Bytes(payload: string): number {
  const padding = payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0;
  return (payload.length * 3) / 4 - padding;
}

const textPart = z.strictObject({ type: z.literal("text"), text: z.string() });

const filePart = z
  .strictObject({
    type: z.literal("file"),
    mediaType: z.enum(["image/jpeg", "image/png"]),
    url: z.string(),
    filename: z.string().max(255).optional(),
  })
  .refine((part) => {
    const match = IMAGE_DATA_URL.exec(part.url);
    return (
      match !== null &&
      match[1] === part.mediaType &&
      base64Bytes(match[2] ?? "") <= MAX_IMAGE_BYTES
    );
  });

const userMessage = z
  .strictObject({
    id: z.string().regex(MESSAGE_ID_PATTERN),
    role: z.literal("user"),
    parts: z.array(z.discriminatedUnion("type", [textPart, filePart])).min(1),
  })
  .refine(
    (message) =>
      message.parts.filter((part) => part.type === "file").length <= MAX_IMAGES_PER_ANSWER,
  )
  .refine((message) =>
    message.parts.some((part) => part.type === "file" || part.text.trim() !== ""),
  );

const chatRequest = z.strictObject({
  threadId: z.string().regex(THREAD_ID_PATTERN),
  trigger: z.enum(["submit-message", "regenerate-message"]),
  messages: z.tuple([userMessage]),
  draft: z.string().optional(),
  responseStyle: z.custom<TutorResponseStyle>(isTutorResponseStyle).optional(),
});

export type ChatRequest = z.infer<typeof chatRequest>;

/** The validated body, or `null` for anything outside the rule above. */
export function parseChatRequest(body: unknown): ChatRequest | null {
  const parsed = chatRequest.safeParse(body);
  return parsed.success ? parsed.data : null;
}
