import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";

// The tutor's shell around the chat: which thread it runs on after mount (this tab's
// stored pair, resumed with its messages, or the server-minted one), what Start over
// and a reopened conversation swap, and the welcome screen. The server actions are mocked seams (their contract:
// lib/tutor-actions.unit.test.ts); the chat itself has its own suite
// (components/chat/novedu-chat.browser.test.tsx).

vi.mock("next/link", () => import("@/tests/mocks/next-link"));
const actions = vi.hoisted(() => ({
  resumeTutorThread: vi.fn(),
  startNewTutorThread: vi.fn(),
  listTutorThreads: vi.fn(),
  openTutorThread: vi.fn(),
}));
vi.mock("@/lib/tutor-actions", () => actions);
vi.mock("@/lib/report-actions", () => ({
  submitChatReport: vi.fn(),
  submitQuizReport: vi.fn(),
  submitProblemReport: vi.fn(),
}));

import type { ComponentProps } from "react";
import { submitChatReport } from "@/lib/report-actions";
import { readTutorThread, writeTutorThread } from "@/lib/tutor-thread-storage";
import { TutorChat } from "./tutor-chat";

const CODE = "a1b2c3d4e5";
const { resumeTutorThread, startNewTutorThread, listTutorThreads, openTutorThread } = actions;
const MINTED = { threadId: "minted-thread", threadToken: "minted-token" };
const STORED = { threadId: "stored-thread", threadToken: "stored-token" };

function renderShell(overrides: Partial<ComponentProps<typeof TutorChat>> = {}) {
  return render(
    <div style={{ height: 600, display: "flex", flexDirection: "column" }}>
      <TutorChat
        code={CODE}
        {...MINTED}
        imageInput={false}
        title="Fractions"
        description="Ask me about fractions."
        exampleQuestions={[{ title: "Halves", question: "What is a half?" }]}
        {...overrides}
      />
    </div>,
  );
}

beforeEach(() => {
  window.sessionStorage.clear();
  resumeTutorThread.mockReset();
});

afterEach(() => vi.unstubAllGlobals());

test("sends the chosen tutor style and displays the server's reply, including on retry", async () => {
  const screen = await renderShell();
  const picker = screen.getByRole("button", { name: /Response style/ });
  await expect.element(picker).toHaveTextContent("Response style Guided");
  await picker.click();
  const menu = screen.getByRole("menu", { name: "Response style" });
  await expect
    .element(menu.getByRole("menuitemradio", { name: /^Guided/ }))
    .toHaveAttribute("aria-checked", "true");
  await expect
    .element(menu.getByText("Explain the concept without routine follow-up questions."))
    .toBeVisible();
  await userEvent.keyboard("{End}{Enter}");
  await expect.element(picker).toHaveTextContent("Response style Visual");

  let turn = 0;
  const fakeReply = vi.fn(async (_url: string, _init: RequestInit) => {
    turn++;
    if (turn === 2) return Response.json({ error: "Try again." }, { status: 500 });
    const text =
      turn === 1
        ? "You selected Visual.\n\nFake model reply 1."
        : "You selected Direct.\n\nFake model reply 2.";
    const chunks = [
      { type: "start", messageId: `assistant-${turn}` },
      { type: "text-start", id: "text" },
      { type: "text-delta", id: "text", delta: text },
      { type: "text-end", id: "text" },
      { type: "finish" },
    ];
    return new Response(
      `${chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join("")}data: [DONE]\n\n`,
    );
  });
  vi.stubGlobal("fetch", fakeReply);

  const send = async (prompt: string) => {
    await screen.getByTestId("chat-input").fill(prompt);
    await screen.getByTestId("chat-send").click();
  };
  await send("How do halves work?");
  const first = screen.getByTestId("chat-assistant-message").first();
  await expect.element(first.getByText("Fake model reply 1.")).toBeVisible();
  await expect.element(first.getByText("You selected Visual.")).toBeVisible();
  expect(JSON.parse(String(fakeReply.mock.calls[0]?.[1].body))).toEqual({
    threadId: MINTED.threadId,
    trigger: "submit-message",
    responseStyle: "visual",
    messages: [
      {
        id: expect.any(String),
        role: "user",
        parts: [{ type: "text", text: "How do halves work?" }],
      },
    ],
  });

  await picker.click();
  await menu.getByRole("menuitemradio", { name: /^Direct/ }).click();
  await send("And quarters?");
  await picker.click();
  await menu.getByRole("menuitemradio", { name: /^Guided/ }).click();
  await screen.getByRole("button", { name: "Retry" }).click();
  const second = screen.getByTestId("chat-assistant-message").nth(1);
  await expect.element(second.getByText("Fake model reply 2.")).toBeVisible();
  await expect.element(second.getByText("You selected Direct.")).toBeVisible();
  await expect.element(first.getByText("You selected Visual.")).toBeVisible();
  expect(JSON.parse(String(fakeReply.mock.calls[2]?.[1].body))).toMatchObject({
    trigger: "regenerate-message",
    responseStyle: "direct",
  });
});

test("a fresh tab adopts the minted thread and shows the welcome", async () => {
  const screen = await renderShell();
  await expect.element(screen.getByTestId("tutor-welcome")).toBeVisible();
  await expect.element(screen.getByRole("heading", { name: "Fractions" })).toBeVisible();
  expect(resumeTutorThread).not.toHaveBeenCalled();
  expect(readTutorThread(CODE)).toEqual(MINTED);

  await screen.getByRole("button", { name: "Halves" }).click();
  await expect.element(screen.getByTestId("chat-input")).toHaveValue("What is a half?");
});

test("the welcome renders the tutor's description as Markdown", async () => {
  const screen = await renderShell({
    description: "I help you write a good **review**.\n\n- structure\n- polite tone",
  });
  const welcome = screen.getByTestId("tutor-welcome");
  await expect.element(welcome.getByText("review", { exact: true })).toBeVisible();
  expect(welcome.element().querySelector("strong")?.textContent).toBe("review");
  expect(welcome.element().querySelectorAll(".prose li")).toHaveLength(2);
  expect(welcome.element().textContent).not.toContain("**");
});

test("a reload resumes this tab's thread with its messages", async () => {
  writeTutorThread(CODE, STORED);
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
  expect(resumeTutorThread).toHaveBeenCalledExactlyOnceWith({ code: CODE, ...STORED });
  expect(readTutorThread(CODE)).toEqual(STORED);
});

test("a refused or failed resume falls back to the minted thread", async () => {
  for (const outcome of [
    () => Promise.resolve({ ok: false }),
    () => Promise.reject(new Error("offline")),
  ]) {
    window.sessionStorage.clear();
    writeTutorThread(CODE, STORED);
    resumeTutorThread.mockReset().mockImplementation(outcome);
    const screen = await renderShell();
    await expect.element(screen.getByTestId("tutor-welcome")).toBeVisible();
    expect(readTutorThread(CODE)).toEqual(MINTED);
    await screen.unmount();
  }
});

test("shows a placeholder, and no toolbar, until the server answers the resume", async () => {
  writeTutorThread(CODE, STORED);
  let answer: (value: unknown) => void = () => {};
  resumeTutorThread.mockReturnValue(
    new Promise((resolve) => {
      answer = resolve;
    }),
  );
  const screen = await renderShell();
  await expect.element(screen.getByText("Restoring your conversation…")).toBeVisible();
  expect(screen.getByRole("button", { name: "Start over" }).query()).toBeNull();
  answer({ ok: true, messages: [] });
  await expect.element(screen.getByTestId("chat-input")).toBeVisible();
});

const NEW_THREAD = { threadId: "new-thread", threadToken: "new-token" };

/** A resumed conversation, with "Start over" confirmed. */
async function startOverFromResumed() {
  writeTutorThread(CODE, STORED);
  resumeTutorThread.mockResolvedValue({
    ok: true,
    messages: [{ id: "a1", role: "assistant", parts: [{ type: "text", text: "Earlier answer" }] }],
  });
  const screen = await renderShell();
  await expect.element(screen.getByText("Earlier answer")).toBeVisible();
  await expect.element(screen.getByRole("button", { name: "Technical problem" })).toBeVisible();
  await screen.getByRole("button", { name: "Start over" }).click();
  await screen.getByRole("dialog").getByRole("button", { name: "Start over" }).click();
  return screen;
}

test("Start over empties the chat; the tab and a report follow the new thread", async () => {
  startNewTutorThread.mockResolvedValue({ ok: true, ...NEW_THREAD });
  vi.mocked(submitChatReport).mockResolvedValue({ ok: true });
  const screen = await startOverFromResumed();

  await expect.element(screen.getByTestId("tutor-welcome")).toBeVisible();
  expect(screen.getByText("Earlier answer").query()).toBeNull();
  expect(readTutorThread(CODE)).toEqual(NEW_THREAD);

  await screen.getByRole("button", { name: "Report" }).click();
  await screen.getByRole("button", { name: "Good" }).click();
  await screen.getByRole("button", { name: "Send report" }).click();
  expect(submitChatReport).toHaveBeenCalledWith(
    expect.objectContaining({ code: CODE, ...NEW_THREAD }),
  );
  // The test must not end inside the report's pending transition.
  await expect.element(screen.getByText(/Thanks/)).toBeVisible();
});

test("a failed Start over shows the reason and keeps the conversation", async () => {
  startNewTutorThread.mockResolvedValue({ ok: false, message: "The window has ended." });
  const screen = await startOverFromResumed();
  await expect.element(screen.getByRole("dialog").getByText("The window has ended.")).toBeVisible();
  await expect.element(screen.getByText("Earlier answer")).toBeInTheDocument();
  expect(readTutorThread(CODE)).toEqual(STORED);
});

test("no history button unless the tutor is per-user", async () => {
  const screen = await renderShell();
  await expect.element(screen.getByRole("button", { name: "Start over" })).toBeVisible();
  expect(screen.getByRole("button", { name: "Previous conversations" }).query()).toBeNull();
});

test("reopening a conversation switches the chat to it with its messages", async () => {
  const older = { threadId: "older-thread", threadToken: "older-token" };
  listTutorThreads.mockResolvedValue({
    ok: true,
    threads: [
      {
        threadId: older.threadId,
        lastActivityAt: new Date(2025, 0, 1, 10, 0),
        userMessageCount: 4,
        preview: { kind: "text", text: "An older question" },
      },
    ],
    more: false,
  });
  openTutorThread.mockResolvedValue({
    ok: true,
    threadToken: older.threadToken,
    messages: [{ id: "a9", role: "assistant", parts: [{ type: "text", text: "An older answer" }] }],
  });
  const screen = await renderShell({ historyEnabled: true });
  await screen.getByRole("button", { name: "Previous conversations" }).click();
  await screen.getByText("An older question").click();

  await expect.element(screen.getByText("An older answer")).toBeVisible();
  expect(readTutorThread(CODE)).toEqual(older);
});
