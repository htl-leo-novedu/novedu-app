import { rm } from "node:fs/promises";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { STORAGE_STATE, TEACHER_STORAGE_STATE } from "./auth.constants";
import { sendAndExpectReply } from "./chat.utils";
import {
  COMPREHENSION_QUIZ_URL,
  hardDeleteFile,
  mintCode,
  purgeCodes,
  READING_QUIZ_URL,
} from "./code.utils";
import { query } from "./db";
import { E2E_IMAGE_ROOT } from "./image-root.constants";
import { setEditorContent, watchErrors } from "./page.utils";

// Listening and reading questions from Preview Quiz Questions to the student's quiz. The
// app under test speaks with the fake Speech (playwright.config.ts) and stores its
// playable MP3s under the harness's own storage root. How each control behaves is a
// component test; here the real pages, actions, files and the usage row work together.

test.use({ storageState: TEACHER_STORAGE_STATE });

const questions = (page: Page) => page.getByRole("list", { name: "Questions" });
const question = (page: Page, name: RegExp) => questions(page).getByRole("button", { name });

/** Opens a question. A click that lands before hydration does nothing, so click until it is open. */
async function openQuestion(page: Page, name: RegExp): Promise<void> {
  await expect(async () => {
    await question(page, name).click();
    await expect(question(page, name)).toHaveAttribute("aria-current", "true", { timeout: 1_000 });
  }).toPass();
}

/** Plays for real: a recording the browser cannot decode never gets a duration. */
async function expectPlaying(page: Page): Promise<void> {
  const player = page.locator("audio");
  await expect(player).toBeVisible();
  await expect
    .poll(() => player.evaluate((audio: HTMLAudioElement) => audio.duration || 0))
    .toBeGreaterThan(0);
}

// Hermetic: a quiz without audio or app-hosted images needs no storage and no database.
test("the preview shows a quiz from a pasted URL without any answer controls", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/files/preview");
  await page.getByLabel("Quiz YAML URL").fill(READING_QUIZ_URL);
  await page.getByRole("button", { name: "Load quiz" }).click();

  await expect(page.getByRole("heading", { name: "Reading Test Quiz" })).toBeVisible();
  await openQuestion(page, /READING-QUESTION/);
  await expect(page.getByText("READING-MATERIAL")).toBeVisible();
  await page.getByRole("button", { name: "Show question" }).click();
  await expect(page.getByRole("region", { name: "Question" })).toContainText("READING-QUESTION");
  await expect(page.getByLabel("Your answer")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Submit/ })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test.describe("with recordings", () => {
  // Both tests count the characters of the one `tts` usage row.
  test.describe.configure({ mode: "serial" });

  // A retry starts without the recordings of the failed run.
  test.beforeEach(async () => {
    const recordings = path.join(E2E_IMAGE_ROOT, "tts");
    await rm(recordings, { recursive: true, force: true });
    const { initImageRoot } = await import("../scripts/lib/image-root.mjs");
    await initImageRoot(E2E_IMAGE_ROOT);
  });

  const ttsCharacters = async () => {
    const [row] = await query<{ total: string | null }>(
      "SELECT sum(tts_characters) AS total FROM novedu_usage_by_code WHERE code = 'tts'",
    );
    return Number(row?.total ?? 0);
  };

  test("a saved quiz is previewed from the editor, which keeps its unsaved edits", {
    tag: ["@live", "@live-db"],
  }, async ({ page, context }) => {
    const name = `e2e-comprehension-${Date.now()}`;
    const quiz = (question: string) => `id: ${name}
name: "${question}"
shuffle: true
question_count: 1
llm:
  model: test-model
questions:
  - id: listening
    question: ${question}
    evaluation: Anything.
    comprehension:
      modes: [both]
      language: de-DE
      voice: de-DE-Mia
      text: SAVED-MATERIAL
  - id: plain
    question: SAVED-PLAIN
    evaluation: Anything.
`;
    await page.goto("/files/new");
    await page.getByLabel(/Name/).fill(name);
    await page.getByLabel("Kind").selectOption("quiz");
    await setEditorContent(page, quiz("SAVED-QUESTION"));
    await page.getByRole("button", { name: "Validate & create" }).click();
    await expect(page).toHaveURL(new RegExp(`/files/edit/${name}$`));

    await setEditorContent(page, quiz("UNSAVED-QUESTION"));
    const opened = context.waitForEvent("page");
    await page.getByRole("link", { name: "Preview Quiz Questions" }).click();
    const preview = await opened;

    // Every question in the file's order, as last saved.
    await expect(questions(preview).getByRole("button")).toContainText([
      "SAVED-QUESTION",
      "SAVED-PLAIN",
    ]);
    await expect(page.locator(".cm-content")).toContainText("UNSAVED-QUESTION");

    await openQuestion(preview, /SAVED-QUESTION/);
    await preview.getByRole("button", { name: "Generate audio", exact: true }).click();
    await expect(preview.getByRole("status").filter({ hasText: "Audio is ready." })).toBeVisible();

    await preview.reload();
    await expect(question(preview, /SAVED-QUESTION/)).toContainText("Audio ready");
    await openQuestion(preview, /SAVED-QUESTION/);
    await preview.getByRole("button", { name: "Play" }).click();
    await expectPlaying(preview);

    await hardDeleteFile(name);
  });

  test("a compound quiz by URL: generate, fill the gap a student met, and answer", {
    tag: ["@live", "@live-db"],
  }, async ({ page, browser }) => {
    test.setTimeout(240_000);
    const before = await ttsCharacters();

    // Opening the preview shows what is missing and generates nothing.
    await page.goto(`/files/preview?url=${encodeURIComponent(COMPREHENSION_QUIZ_URL)}`);
    await expect(questions(page).getByRole("button")).toContainText([
      "PLAIN-QUESTION",
      "Image missing",
      "Audio missing",
      "Text",
      "Audio missing",
      "Audio missing",
    ]);
    expect(await ttsCharacters()).toBe(before);

    // One dialogue, shared by both questions of the included quiz.
    await openQuestion(page, /DIALOGUE-QUESTION/);
    await page.getByRole("button", { name: "Generate audio", exact: true }).click();
    await expect(question(page, /DIALOGUE-QUESTION/)).toContainText("Audio ready");
    await expect(question(page, /AGAIN-QUESTION/)).toContainText("Audio ready");
    const afterDialogue = await ttsCharacters();
    expect(afterDialogue).toBeGreaterThan(before);

    // Only the passage is left, and its first attempt fails (the fixture's marker). The
    // server remembers that attempt: after a run that broke off here, restart it.
    await page.getByRole("button", { name: "Generate all audio" }).click();
    await expect(page.getByText("Audio for 1 of 1 question could not be generated.")).toBeVisible();
    await expect(question(page, /PASSAGE-QUESTION/)).toContainText("Audio missing");
    expect(await ttsCharacters()).toBe(afterDialogue);

    // A student meets the gap.
    const code = await mintCode({ module: "quiz", file: COMPREHENSION_QUIZ_URL });
    const context = await browser.newContext({ storageState: STORAGE_STATE });
    const student = await context.newPage();
    await student.goto(`/${code}`);
    const answer = async (next: string) => {
      await student.getByLabel("Your answer").fill("My answer.");
      await student.getByRole("button", { name: /^Submit/ }).click();
      await student.getByRole("button", { name: next, exact: true }).click({ timeout: 60_000 });
    };
    await expect(student.getByText("PLAIN-QUESTION")).toBeVisible();
    await answer("Next question");
    await expect(student.getByText("PICTURE-QUESTION")).toBeVisible();
    await answer("Next question");

    await student.getByRole("button", { name: "Play" }).click();
    await expect(student.getByText("Audio is not available yet.")).toBeVisible();
    // Listen-only: neither the page nor its data holds the words.
    expect(await student.content()).not.toContain("PASSAGE-MATERIAL");
    expect(await ttsCharacters()).toBe(afterDialogue);

    // The teacher fills it, and the student tries again without reloading.
    await page.getByRole("button", { name: "Generate all audio" }).click();
    await expect(page.getByText("Audio is ready.")).toBeVisible();
    const afterPassage = await ttsCharacters();
    expect(afterPassage).toBeGreaterThan(afterDialogue);
    await student.getByRole("button", { name: "Try again" }).click();
    await expectPlaying(student);

    await student.getByRole("button", { name: "Show question" }).click();
    await student.getByLabel("Your answer").fill("They spoke.");
    await student.getByRole("button", { name: /^Submit/ }).click();
    await expect(student.getByText("Fake LLM verdict: correct.")).toBeVisible({ timeout: 60_000 });
    await student.getByRole("button", { name: "Chat about this" }).click();
    await sendAndExpectReply(student, { message: "What did they say?" });
    // The discussion's seeds carry the words, and they stay on the server.
    expect(await student.content()).not.toContain("PASSAGE-MATERIAL");
    await student.keyboard.press("Escape");
    await student.getByRole("button", { name: "Next question" }).click();

    for (const next of ["Next question", "Next question", "Finish"]) {
      await student.getByRole("button", { name: "Show question" }).click();
      await answer(next);
    }
    await expect(student.getByText("PASSAGE-QUESTION")).toHaveCount(0);
    expect(await ttsCharacters()).toBe(afterPassage);

    await context.close();
    await purgeCodes([code]);
  });
});
