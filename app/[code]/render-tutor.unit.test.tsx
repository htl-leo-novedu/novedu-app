import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The tutor module's student render: it loads + builds the tutor prompt from the
// code's file_url and renders the chat, or shows the validation errors on a broken
// tutor. Invoked directly (it is an async server component) with the loader
// mocked, so no DB/LLM; runs in CI.

const loadAndBuildTutorPrompt = vi.hoisted(() => vi.fn());
// The server's YAML fetcher as a sentinel (its resolution is tested in
// lib/app-hosted-fetcher.unit.test.ts); here only that the render loads through it.
const serverFetcher = vi.hoisted(() => vi.fn());

vi.mock("@/lib/tutors", () => ({
  loadAndBuildTutorPrompt,
  sampleExampleQuestions: (q: unknown) => q ?? [],
}));
vi.mock("@/lib/app-hosted-fetcher", () => ({ serverYamlFetcher: async () => serverFetcher }));
// Stub the chat so the happy path needs no CopilotKit/runtime.
vi.mock("../tutor-chat", () => ({
  TutorChat: ({
    code,
    historyEnabled,
    board,
  }: {
    code: string;
    historyEnabled: boolean;
    board: boolean;
  }) => (
    <div data-testid="chat" data-history={String(historyEnabled)} data-board={String(board)}>
      chat for {code}
    </div>
  ),
}));
// The new chat, picked by the user's "New chat (preview)" setting.
vi.mock("../_tutor/tutor-new-chat", () => ({
  TutorNewChat: ({ code }: { code: string }) => (
    <div data-testid="new-chat">new chat for {code}</div>
  ),
}));
const getUserSettings = vi.hoisted(() => vi.fn());
vi.mock("@/lib/user-settings-store", () => ({ getUserSettings }));
// The history gate's own store and YAML reads are never reached by the pure
// `historyEnabled` this render uses; stubbed so the import needs no database.
vi.mock("@/lib/tutor-history-store", () => ({ ownsTutorThread: vi.fn() }));

import type { CodeEntry } from "@/lib/code-store";
import { RenderTutor } from "./render-tutor";

const entry = {
  code: "a1b2c3d4e5",
  module: "tutor",
  fileUrl: "https://example.com/t.yaml",
} as unknown as CodeEntry;

async function render(frozenAnonymous = true) {
  const element = await RenderTutor({
    entry: { ...entry, anonymous: frozenAnonymous },
    code: "a1b2c3d4e5",
    userId: "u1",
    threadId: "t1",
    threadToken: "tok",
  });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  getUserSettings.mockResolvedValue({ saveQuizResults: false, newChat: false });
});

describe("RenderTutor", () => {
  it("valid + loadable tutor → renders the chat", async () => {
    loadAndBuildTutorPrompt.mockResolvedValue({
      ok: true,
      prompt: "system prompt",
      warnings: [],
      imageInput: true,
      title: "Tutor",
      description: "",
      exampleQuestions: [],
      tools: [],
    });
    const html = await render();
    expect(html).toContain("chat for a1b2c3d4e5");
    expect(html).toContain('data-board="false"');
    expect(loadAndBuildTutorPrompt).toHaveBeenCalledWith(entry.fileUrl, serverFetcher);
  });

  // "Previous conversations" only when the frozen flag on the code row AND the
  // live flag from the YAML this render built are both false.
  it.each([
    [false, false, true],
    [false, true, false],
    [true, false, false],
    [true, true, false],
  ])("frozen anonymous %s, live %s → historyEnabled %s", async (frozen, live, expected) => {
    loadAndBuildTutorPrompt.mockResolvedValue({
      ok: true,
      prompt: "system prompt",
      warnings: [],
      imageInput: false,
      title: "Tutor",
      description: "",
      exampleQuestions: [],
      anonymous: live,
      tools: [],
    });
    const html = await render(frozen);
    expect(html).toContain(`data-history="${expected}"`);
    // The live flag comes from this render's own build: one YAML load, no second fetch.
    expect(loadAndBuildTutorPrompt).toHaveBeenCalledTimes(1);
  });

  it("a tutor granted the board tool gets the board pane", async () => {
    loadAndBuildTutorPrompt.mockResolvedValue({
      ok: true,
      prompt: "system prompt",
      warnings: [],
      imageInput: false,
      title: "Tutor",
      description: "",
      exampleQuestions: [],
      tools: ["random_number", "board"],
    });
    expect(await render()).toContain('data-board="true"');
  });

  // The opt-in: only the user's own setting switches the tutor to the new chat; a
  // failed settings read keeps the default.
  it.each([
    [{ saveQuizResults: false, newChat: true }, "new-chat"],
    [{ saveQuizResults: false, newChat: false }, "chat"],
    [undefined, "chat"],
  ])("settings %j → %s", async (settings, testId) => {
    loadAndBuildTutorPrompt.mockResolvedValue({
      ok: true,
      prompt: "system prompt",
      warnings: [],
      imageInput: false,
      title: "Tutor",
      description: "",
      exampleQuestions: [],
      tools: [],
    });
    getUserSettings.mockResolvedValue(settings);
    expect(await render()).toContain(`data-testid="${testId}"`);
    expect(getUserSettings).toHaveBeenCalledWith("u1");
  });

  it("broken tutor → renders the load-failure notice and error list, no chat", async () => {
    loadAndBuildTutorPrompt.mockResolvedValue({
      ok: false,
      errors: [{ code: "MISSING_REQUIRED_VARIABLE", message: "Required variable missing." }],
      warnings: [],
    });
    const html = await render();
    expect(html).toContain("This tutor cannot be loaded");
    expect(html).toContain("MISSING_REQUIRED_VARIABLE");
    expect(html).not.toContain('data-testid="chat"');
  });
});
