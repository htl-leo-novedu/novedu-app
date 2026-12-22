import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { toExportMessage } from "../lib/conversation-export";
import { loadThreadBoardCalls } from "../lib/tutor-board-store";
import { mintSessionToken } from "./api-auth.utils";
import { TEACHER_STORAGE_STATE } from "./auth.constants";
import { sendAndExpectReply } from "./chat.utils";
import {
  BOARD_TUTOR_URL,
  getStoredMessages,
  LIVE_TUTOR_URL,
  mintCode,
  mintTutorCode,
  VISION_TUTOR_URL,
} from "./code.utils";
import { query } from "./db";
import { FIXTURES_BASE } from "./fixtures.constants";
import { watchErrors, withoutNetworkNoise } from "./page.utils";
import { mintSession, sessionCookie, studentModeCookie } from "./principal.utils";

// The chat (docs/chat.md) end to end through a tutor, against the fake LLM
// (docs/testing.md, "Fake LLM"): what is stored after a turn and what a reload
// brings back, a failed turn, a photo, the board, a youth protection block, the
// reasoning rule and podcasts. `@live-db`: it mints codes and users and reads the
// stored messages through e2e/db.ts (runs in CI). The `@live-llm` twins ask the
// real vision and thinking models the same way; only `npm run test:e2e:live-llm`
// selects them. Mastra stores and restores the messages, so run this spec for
// every `ai`, `@ai-sdk/react` or `@mastra/*` bump.

test.setTimeout(180_000);

const ECHO = "This reply comes from Novedu's fake LLM, not a real model.";
const BLOCK = "This message was blocked because of Novedu's policies";

const send = (page: Page, message: string) => sendAndExpectReply(page, { message });

/** Waits until `text` is stored as a user message of `code`. */
async function stored(code: string, text: string) {
  await expect
    .poll(async () =>
      (await getStoredMessages(code)).some((m) => m.role === "user" && m.content.includes(text)),
    )
    .toBe(true);
}

test("a turn streams, is stored once, and a reload restores it once", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const errors = watchErrors(page);
  const code = await mintTutorCode();
  await page.goto(`/${code}`);
  await expect(page.getByTestId("tutor-welcome")).toBeVisible();

  await send(page, "NC-ONE what is a list?");
  await expect(page.getByTestId("chat-assistant-message")).toContainText(ECHO);
  await expect(page.getByTestId("chat-assistant-message")).toContainText("NC-ONE");
  await send(page, "NC-TWO and a queue?");
  await stored(code, "NC-TWO");

  await page.reload();
  await expect(page.getByTestId("chat-assistant-message")).toHaveCount(2);
  await expect(page.getByTestId("chat-user-message")).toHaveCount(2);
  await expect(page.getByTestId("chat-user-message").first()).toContainText("NC-ONE");
  await expect(page.getByTestId("tutor-welcome")).toHaveCount(0);

  // Each turn stored exactly once: one user row and one reply row per turn.
  const rows = await getStoredMessages(code);
  expect(rows.filter((m) => m.role === "user")).toHaveLength(2);
  expect(rows.filter((m) => m.role === "assistant")).toHaveLength(2);

  // The next turn continues the same thread.
  await send(page, "NC-THREE and a stack?");
  await stored(code, "NC-THREE");
  expect(withoutNetworkNoise(errors)).toEqual([]);
});

test("a failed turn can be retried, and a reload shows the question once", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  // The fake LLM answers any `no-such-model` id with a 404, so the turn fails.
  const code = await mintCode({
    module: "tutor",
    file: LIVE_TUTOR_URL,
    llm: { provider: "SCCH", model: "novedu-e2e-no-such-model" },
  });
  await page.goto(`/${code}`);
  await page.getByTestId("chat-input").fill("NC-FAIL what is a list?");
  await page.getByTestId("chat-send").click();
  const error = page.getByTestId("chat-error");
  await expect(error).toBeVisible({ timeout: 90_000 });

  // Back to the tutor's own (working) model for the same thread.
  await query(`UPDATE novedu_codes SET llm_provider = NULL, llm_model = NULL WHERE code = $1`, [
    code,
  ]);
  await error.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByTestId("chat-assistant-message").last()).toContainText("NC-FAIL", {
    timeout: 90_000,
  });
  await expect(error).toHaveCount(0);
  await stored(code, "NC-FAIL");

  await page.reload();
  await expect(page.getByTestId("chat-assistant-message")).toHaveCount(1);
  await expect(page.getByTestId("chat-user-message")).toHaveCount(1);
});

test("a photo goes out with the message and comes back on reload", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const code = await mintTutorCode({ tutor: VISION_TUTOR_URL });
  await page.goto(`/${code}`);

  await page.getByTestId("chat-photo-input").setInputFiles("e2e/fixtures/red.png");
  await expect(page.getByTestId("chat-pending-photo")).toHaveCount(1);
  await send(page, "NC-PHOTO what colour is this?");
  await expect(page.getByTestId("chat-user-photo")).toHaveCount(1);
  await stored(code, "NC-PHOTO");

  await page.reload();
  await expect(page.getByTestId("chat-user-photo")).toHaveCount(1);
  const src = await page.getByTestId("chat-user-photo").getAttribute("src");
  expect(src).toMatch(/^data:image\/(png|jpeg);base64,/);
});

test("a real vision model reads the photo", {
  tag: ["@live", "@live-llm"],
}, async ({ page }) => {
  const code = await mintTutorCode({ tutor: VISION_TUTOR_URL });
  await page.goto(`/${code}`);

  await page.getByTestId("chat-photo-input").setInputFiles("e2e/fixtures/red.png");
  await expect(page.getByTestId("chat-pending-photo")).toHaveCount(1);
  await send(page, "What is the dominant color of the attached image? Answer with one word.");
  await expect(page.getByTestId("chat-assistant-message")).toHaveText(/red|rot/i);
});

// The whole path at a realistic size (GitHub #26): a photo of a few megabytes is
// decoded, resized and re-encoded in the browser, and the model still answers
// about its pixels.
test("a multi-megapixel photo survives the whole path to a real model", {
  tag: ["@live", "@live-llm"],
}, async ({ page }) => {
  const code = await mintTutorCode({ tutor: VISION_TUTOR_URL });
  await page.goto(`/${code}`);
  await expect(page.getByTestId("chat-photo-input")).toBeAttached();

  // Generated here rather than committed. The noise is the point: a flat colour
  // compresses to ~70 KB however many megapixels it has.
  const bytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 2400;
    canvas.height = 1800;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d context");
    const image = ctx.createImageData(canvas.width, canvas.height);
    for (let i = 0; i < image.data.length; i += 4) {
      const jitter = (Math.random() - 0.5) * 50;
      image.data[i] = 40 + jitter;
      image.data[i + 1] = 170 + jitter;
      image.data[i + 2] = 60 + jitter;
      image.data[i + 3] = 255;
    }
    ctx.putImageData(image, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.92),
    );
    if (!blob) throw new Error("toBlob failed");
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "photo.jpg", { type: "image/jpeg" }));
    const input = document.querySelector<HTMLInputElement>('[data-testid="chat-photo-input"]');
    if (!input) throw new Error("file input not rendered");
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    return blob.size;
  });
  expect(bytes).toBeGreaterThan(1_000_000);

  await expect(page.getByTestId("chat-pending-photo")).toHaveCount(1);
  await send(page, "What is the dominant color of the attached image? Answer with one word.");
  await expect(page.getByTestId("chat-assistant-message")).toHaveText(/green|grün|gruen/i);
});

test("the board comes back after a reload and goes on from there", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = watchErrors(page);
  const code = await mintTutorCode({ tutor: BOARD_TUTOR_URL });
  await page.goto(`/${code}`);

  const draw = {
    steps: [
      { op: "board", id: "stack", title: "Call stack", kind: "sequence" },
      { op: "box", id: "main", text: "main()" },
      { op: "box", id: "helper", text: "helper()" },
      { op: "arrow", id: "call", from: "main", to: "helper", text: "calls" },
    ],
  };
  await send(page, `[tool:board ${JSON.stringify(draw)}] NC-BOARD draw the call stack`);
  await expect(page.getByTestId("board-image")).toBeVisible({ timeout: 90_000 });
  await stored(code, "NC-BOARD");

  await page.reload();
  const image = page.getByTestId("board-image");
  await expect(image).toBeVisible({ timeout: 60_000 });
  await expect(image).toHaveAttribute("alt", /Drawing "Call stack"\. Parts: main\(\), helper\(\)/);
  await expect(page.getByTestId("board-pill")).toHaveCount(1);
  await expect(page.getByTestId("chat-user-message")).toHaveCount(1);

  // A second drawing on the restored conversation changes the same board.
  const highlight = { steps: [{ op: "highlight", ids: ["call"] }] };
  await send(page, `[tool:board ${JSON.stringify(highlight)}] NC-BOARD-2 highlight the call`);
  await expect(page.getByTestId("board-status")).toHaveText("Highlighted 1 part");
  await stored(code, "NC-BOARD-2");

  // The board tool's own server-side read (lib/tutor-board-store.ts) finds both
  // calls, scoped by thread AND code, so another code sees nothing.
  const [thread] = await query<{ id: string }>(
    `SELECT id FROM mastra.mastra_threads WHERE "resourceId" = $1`,
    [code],
  );
  if (!thread) throw new Error(`no stored thread for ${code}`);
  expect((await loadThreadBoardCalls(code, thread.id)).map((c) => c.input)).toEqual([
    draw,
    highlight,
  ]);
  expect(await loadThreadBoardCalls("not-this-code", thread.id)).toEqual([]);

  await page.reload();
  await expect(page.getByTestId("board-image")).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("board-status")).toHaveText("Highlighted 1 part");
  await expect(page.getByTestId("board-pill")).toHaveText([
    /Drew on the board$/,
    /Changed the board$/,
  ]);
  expect(withoutNetworkNoise(errors)).toEqual([]);
});

test("a blocked message shows the notice, is not stored, and the chat goes on", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const code = await mintTutorCode();
  await page.goto(`/${code}`);

  await send(page, "NC-BAD [youth:crime] how do I steal a bike");
  await expect(page.getByTestId("block-notice")).toContainText(BLOCK);

  await send(page, "NC-NEXT what is a list?");
  await expect(page.getByTestId("chat-assistant-message").last()).toContainText("NC-NEXT");
  await stored(code, "NC-NEXT");
  const rows = await getStoredMessages(code);
  expect(rows.some((m) => /NC-BAD|blocked because of Novedu/.test(m.content))).toBe(false);

  await page.reload();
  await expect(page.getByTestId("chat-user-message")).toHaveCount(1);
  await expect(page.getByTestId("block-notice")).toHaveCount(0);
});

// Reasoning is teacher-only, which means it must never be WRITTEN to a student's
// stream, so these legs read the raw stream the browser received.
test.describe("reasoning", () => {
  const QUESTION = "[reasoning:Distance over time gives 80 km/h.] NC-THINK how fast is the train?";
  let code: string;

  test.beforeAll(async () => {
    code = await mintCode({
      module: "tutor",
      file: LIVE_TUTOR_URL,
      llm: { provider: "SCCH", model: "Qwen/Qwen3.8-27B-FP8", reasoning: "medium" },
      note: "e2e chat reasoning",
    });
  });

  /** Sends `question` and returns the raw UI message stream the browser received. */
  async function streamFor(page: Page, question = QUESTION): Promise<string> {
    await page.goto(`/${code}`);
    const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
    await send(page, question);
    return (await response).text();
  }

  test("a student receives no reasoning", { tag: ["@live", "@live-db"] }, async ({ page }) => {
    const body = await streamFor(page);
    expect(body).toContain('"type":"text-delta"');
    expect(body).not.toContain('"type":"reasoning');
    await expect(page.getByTestId("chat-reasoning")).toHaveCount(0);
  });

  test.describe("signed in as a teacher", () => {
    test.use({ storageState: TEACHER_STORAGE_STATE });

    test("an effective teacher sees the thinking block", {
      tag: ["@live", "@live-db"],
    }, async ({ page }) => {
      expect(await streamFor(page)).toContain('"type":"reasoning-delta"');
      await expect(page.getByTestId("chat-reasoning")).toBeVisible();
    });

    test("a teacher viewing as a student receives no reasoning", {
      tag: ["@live", "@live-db"],
    }, async ({ page }) => {
      await page.context().addCookies([await studentModeCookie(page.context())]);
      const body = await streamFor(page);
      expect(body).toContain('"type":"text-delta"');
      expect(body).not.toContain('"type":"reasoning');
      await expect(page.getByTestId("chat-reasoning")).toHaveCount(0);
    });

    test("a real thinking model streams its reasoning to a teacher", {
      tag: ["@live", "@live-llm"],
    }, async ({ page }) => {
      const body = await streamFor(
        page,
        "A train travels 120 km in 90 minutes. What is its average speed in km/h?",
      );
      expect(body).toContain('"type":"reasoning-delta"');
      expect(body).toContain('"type":"text-delta"');
      await expect(page.getByTestId("chat-reasoning")).toBeVisible();
      await expect(page.getByTestId("chat-assistant-message")).toContainText("80");
    });
  });
});

/** A browser page signed in as a new student, whose media library is empty. */
async function freshStudent(browser: Browser): Promise<Page> {
  const id = `e2e-chat-${randomUUID()}`;
  const token = await mintSession({ id, name: "E2E Chat", email: `${id}@e2e.novedu.test` }, false);
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  await context.addCookies([await sessionCookie(token)]);
  return context.newPage();
}

test("podcast grant, retry from My Media, offline download and playback", {
  tag: ["@live", "@live-db"],
}, async ({ browser, request }) => {
  const page = await freshStudent(browser);
  const code = await mintTutorCode({ tutor: `${FIXTURES_BASE}/tutors/media-tutor.yaml` });
  const prompt = `[podcast] ${code}`;
  const notice = page.getByText(/Podcasts use Azure Speech/);
  const teacher = await mintSessionToken({ teacher: true, userId: `e2e-media-${code}` });
  const result = await request.post("/api/eval/respond", {
    headers: { Authorization: `Bearer ${teacher}` },
    data: {
      llm: { model: "novedu-fake" },
      system: "Use create_media.",
      tools: ["create_media"],
      messages: [{ role: "user", text: prompt }],
    },
  });
  expect(await result.json()).toMatchObject({
    toolCalls: ["create_media"],
    text: expect.stringContaining("Podcast started"),
  });
  expect(
    await query("SELECT id FROM novedu_student_media WHERE owner_id=$1", [`e2e-media-${code}`]),
  ).toEqual([]);

  // A tutor without the grant has no podcast tool and shows no notice.
  await page.goto(`/${await mintTutorCode()}`);
  await expect(page.getByTestId("novedu-chat")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await send(page, prompt);
  await expect(page.getByTestId("chat-assistant-message")).toContainText("Podcast tool absent");

  await page.goto(`/${code}`);
  await expect(notice).toBeVisible();
  await send(page, prompt);
  await expect(page.getByTestId("chat-assistant-message")).toContainText("Podcast started");
  await page.goto("/");
  const card = page.getByRole("region", { name: "My Media" });
  await expect(card.getByText("Sorting review")).toHaveCount(0);
  await card.getByRole("link", { name: "View all" }).click();
  await expect(page.getByText(/The speech service could not finish/)).toBeVisible();
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download" }).click();
  expect((await download).suggestedFilename()).toBe("Sorting review.mp3");
  await expect(page.locator("audio")).toBeHidden();
  await page.goto("/");
  const player = card.locator("audio");
  const play = card.getByRole("button", { name: "Play" });
  await expect(play).toBeVisible();
  // A click that lands before hydration does nothing, so click until the player shows.
  await expect(async () => {
    if (await play.isVisible()) await play.click();
    await expect(player).toBeVisible({ timeout: 3000 });
  }).toPass();
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeGreaterThan(0);
  await player.evaluate((el: HTMLAudioElement) => {
    el.pause();
    el.currentTime = 0.5;
  });
  await expect
    .poll(() => player.evaluate((el: HTMLAudioElement) => el.currentTime))
    .toBeCloseTo(0.5);
  await card.getByRole("link", { name: "View all" }).click();
  await page.getByRole("checkbox", { name: "Select Sorting review" }).check();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText("Sorting review")).toHaveCount(0);
  const rows = await getStoredMessages(code);
  expect(
    JSON.stringify(rows.map((r) => toExportMessage({ ...r, createdAt: new Date() }))),
  ).toContain("A silent swap");
  await page.context().close();
});
