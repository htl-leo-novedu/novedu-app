import { beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The tutor's shell on the new chat: which thread it runs on after mount (this
// tab's stored pair, resumed with its messages, or the server-minted one), and
// the welcome screen. The server actions are mocked seams (their contract:
// lib/tutor-actions.unit.test.ts); the chat itself has its own suite
// (components/chat/novedu-chat.browser.test.tsx).

vi.mock("next/link", () => import("@/tests/mocks/next-link"));
const resumeTutorThread = vi.hoisted(() => vi.fn());
vi.mock("@/lib/tutor-actions", () => ({
  resumeTutorThread,
  startNewTutorThread: vi.fn(),
  listTutorThreads: vi.fn(),
  openTutorThread: vi.fn(),
}));
vi.mock("@/lib/report-actions", () => ({ submitChatReport: vi.fn(), submitQuizReport: vi.fn() }));

import { readTutorThread, writeTutorThread } from "@/lib/tutor-thread-storage";
import { TutorNewChat } from "./tutor-new-chat";

const CODE = "a1b2c3d4e5";
const MINTED = { threadId: "minted-thread", threadToken: "minted-token" };
const STORED = { threadId: "stored-thread", threadToken: "stored-token" };

function renderShell() {
  return render(
    <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
      <TutorNewChat
        code={CODE}
        {...MINTED}
        imageInput={false}
        title="Fractions"
        description="Ask me about fractions."
        exampleQuestions={[{ title: "Halves", question: "What is a half?" }]}
      />
    </div>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  resumeTutorThread.mockReset();
});

test("a fresh tab adopts the minted thread and shows the welcome", async () => {
  const screen = await renderShell();
  await expect.element(screen.getByTestId("tutor-welcome")).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Fractions" })).toBeVisible();
  expect(resumeTutorThread).not.toHaveBeenCalled();
  expect(readTutorThread(CODE, "new")).toEqual(MINTED);

  await screen.getByRole("button", { name: "Halves" }).click();
  await expect.element(screen.getByTestId("chat-input")).toHaveValue("What is a half?");
});

test("a reload resumes this tab's thread with its messages", async () => {
  writeTutorThread(CODE, STORED, "new");
  resumeTutorThread.mockResolvedValue({
    ok: true,
    messages: [
      { id: "u1", role: "user", parts: [{ type: "text", text: "Earlier question" }] },
      { id: "a1", role: "assistant", parts: [{ type: "text", text: "Earlier answer" }] },
    ],
  });
  const screen = await renderShell();
  await expect.element(screen.getByText("Earlier answer")).toBeVisible();
  await expect.element(screen.getByTestId("tutor-welcome")).not.toBeInTheDocument();
  expect(resumeTutorThread).toHaveBeenCalledExactlyOnceWith({
    code: CODE,
    ...STORED,
    withMessages: true,
  });
  expect(readTutorThread(CODE, "new")).toEqual(STORED);
});

test("a refused or failed resume falls back to the minted thread", async () => {
  for (const outcome of [
    () => Promise.resolve({ ok: false }),
    () => Promise.reject(new Error("offline")),
  ]) {
    window.sessionStorage.clear();
    writeTutorThread(CODE, STORED, "new");
    resumeTutorThread.mockReset().mockImplementation(outcome);
    const screen = await renderShell();
    await expect.element(screen.getByTestId("tutor-welcome")).toBeVisible();
    expect(readTutorThread(CODE, "new")).toEqual(MINTED);
    screen.unmount();
  }
});

test("never resumes the CopilotKit chat's thread", async () => {
  writeTutorThread(CODE, STORED);
  const screen = await renderShell();
  await expect.element(screen.getByTestId("tutor-welcome")).toBeVisible();
  expect(resumeTutorThread).not.toHaveBeenCalled();
});
