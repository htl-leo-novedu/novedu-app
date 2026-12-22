import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The writing module's chat: the student's current draft travels with every message
// (the agent's `getCurrentText` tool returns it). The chat itself has its own suite
// (components/chat/novedu-chat.browser.test.tsx).

vi.mock("@/lib/report-actions", () => ({
  submitChatReport: vi.fn(),
  submitQuizReport: vi.fn(),
  submitProblemReport: vi.fn(),
}));

import { WritingChat } from "@/app/[code]/_writing/writing-chat";

const THREAD_ID = "0f8fad5b-d9cb-469f-a165-70867728950e";
const HEADERS = { "x-code": "a1b2c3d4e5", "x-thread-token": "deadbeef" };

afterEach(() => vi.unstubAllGlobals());

test("sends the draft as it is at the moment of sending", async () => {
  const fetchSpy = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ error: "Closed for this test." }, { status: 403 }),
  );
  const currentTextRef = { current: "draft A" };
  const screen = await render(
    <WritingChat
      code="a1b2c3d4e5"
      threadId={THREAD_ID}
      runtimeHeaders={HEADERS}
      currentTextRef={currentTextRef}
    />,
  );
  await expect.element(screen.getByText(/can read your current draft/)).toBeVisible();

  vi.stubGlobal("fetch", fetchSpy);
  for (const draft of ["draft B", "draft C"]) {
    currentTextRef.current = draft;
    await screen.getByTestId("chat-input").fill("How is it?");
    await screen.getByTestId("chat-send").click();
    await vi.waitFor(() => {
      const body = JSON.parse(String(fetchSpy.mock.lastCall?.[1].body));
      expect(body).toMatchObject({ threadId: THREAD_ID, draft });
      expect(body.messages).toHaveLength(1);
    });
    await expect.element(screen.getByText("Closed for this test.")).toBeVisible();
  }
});
