import { expect, it, vi } from "vitest";
import { ChatRejectedError, createChatTransport } from "./chat-transport";

// What a request that never reached the route's stream looks like to the chat. The
// route's own rejections and the posted body are covered with the writing chat
// (app/[code]/_writing/writing-chat.browser.test.tsx).

/** Sends one message, with `response` as the server's answer. */
function send(response: Response) {
  vi.stubGlobal("fetch", async () => response);
  return createChatTransport({
    threadId: "t1",
    headers: { "x-code": "a1b2c3d4e5", "x-thread-token": "t" },
    api: "http://localhost/api/chat",
  }).sendMessages({
    trigger: "submit-message",
    chatId: "t1",
    messageId: undefined,
    messages: [{ id: "u1", role: "user", parts: [{ type: "text", text: "Hi" }] }],
    abortSignal: undefined,
  });
}

it("a proxy's error page becomes a neutral line, never its own text", async () => {
  const rejection = send(new Response("<html>upstream</html>", { status: 502 }));
  await expect(rejection).rejects.toBeInstanceOf(ChatRejectedError);
  await expect(rejection).rejects.toMatchObject({
    status: 502,
    message: "The message could not be sent. Try again in a moment.",
  });
});

it("a redirect to the sign-in page is a rejection, not an empty reply", async () => {
  const signInPage = new Response("<html>Sign in</html>");
  Object.defineProperty(signInPage, "redirected", { value: true });
  await expect(send(signInPage)).rejects.toMatchObject({
    status: 401,
    message: expect.stringContaining("signed out"),
  });
});
