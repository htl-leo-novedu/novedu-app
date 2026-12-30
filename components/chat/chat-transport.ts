import { type ChatTransport, DefaultChatTransport, type UIMessage } from "ai";
import type { RuntimeHeaders } from "@/lib/runtime-headers";
import { isTutorResponseStyle } from "@/lib/tutor-response-style";

// How the chat talks to `POST /api/chat` (docs/chat.md). The AI SDK's default
// transport with two changes:
//
// - The body is ours: the `threadId`, the trigger and ONLY the last message (the
//   new user message with its photos, or on a retry the stored user message the
//   reply failed for). Mastra memory holds the history, so the transcript is never
//   re-sent; the route rejects anything else (lib/chat-request.ts). The writing
//   chat adds the editor's text as `draft`, read at the moment of sending. The
//   tutor adds the user turn's selected `responseStyle`.
// - A rejection before the stream (401, 403, 413, 400, …) becomes a
//   `ChatRejectedError` carrying the route's fixed, user-facing message, so the
//   chat can show it instead of the generic error line. The default transport
//   would turn the whole response body into the error message. A signed-out browser
//   is one too: `proxy.ts` redirects its request to the sign-in page, whose 200 would
//   otherwise read as an empty reply.
//
// `NoveduChat` takes a transport as a prop: the writing chat passes its own with
// `getDraft`, and the component tests inject a scripted one that streams fixed UI
// message chunks, with no server.

/** A request the route refused before any reply streamed. */
export class ChatRejectedError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ChatRejectedError";
  }
}

const SIGNED_OUT = "You are signed out. Sign in again in a new tab, then send your message again.";

/** The route's `{ error }` text, or a neutral line when the body is anything else. */
async function rejectionMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: unknown };
    if (typeof body.error === "string" && body.error) return body.error;
  } catch {
    // Not the route's JSON (a proxy's error page): fall through.
  }
  return "The message could not be sent. Try again in a moment.";
}

export function createChatTransport(input: {
  threadId: string;
  headers: RuntimeHeaders;
  api?: string;
  /** The text in the writing editor, sent along with every message. */
  getDraft?: () => string;
}): ChatTransport<UIMessage> {
  return new DefaultChatTransport<UIMessage>({
    api: input.api ?? "/api/chat",
    headers: input.headers,
    prepareSendMessagesRequest: ({ messages, trigger }) => {
      const last = messages.at(-1);
      const style = last?.metadata;
      return {
        body: {
          threadId: input.threadId,
          trigger,
          ...(input.getDraft ? { draft: input.getDraft() } : {}),
          ...(last?.role === "user" && isTutorResponseStyle(style) ? { responseStyle: style } : {}),
          // Text and photos only: nothing else belongs in a user message.
          messages: last
            ? [
                {
                  id: last.id,
                  role: last.role,
                  parts: last.parts.filter((p) => p.type === "text" || p.type === "file"),
                },
              ]
            : [],
        },
      };
    },
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      if (response.redirected || response.status === 401)
        throw new ChatRejectedError(401, SIGNED_OUT);
      if (!response.ok)
        throw new ChatRejectedError(response.status, await rejectionMessage(response));
      return response;
    },
  });
}
