import { randomUUID } from "node:crypto";
import { type Browser, expect, type Page, test } from "@playwright/test";
import {
  BOARD_TUTOR_URL,
  getStoredMessages,
  LIVE_TUTOR_URL,
  mintCode,
  mintTutorCode,
  VISION_TUTOR_URL,
} from "./code.utils";
import { query } from "./db";
import { watchErrors, withoutNetworkNoise } from "./page.utils";
import { mintSession, sessionCookie, studentModeCookie } from "./principal.utils";

// The tutor on Novedu's new chat (docs/chat.md) end to end, against the fake LLM
// (docs/testing.md, "Fake LLM"): the Settings switch, a turn and its restore on
// reload, a photo, the board, a youth protection block and the reasoning rule.
// Each test signs in a FRESH user, since the setting is per user and the shared
// principals must keep the CopilotKit chat for every other spec. `@live-db`: it
// mints codes, users and settings through e2e/db.ts (runs in CI). The two
// `@live-llm` twins ask the real vision and thinking models the same way; only
// `npm run test:e2e:live-llm` selects them.

test.setTimeout(180_000);

const ECHO = "This reply comes from Novedu's fake LLM, not a real model.";
const BLOCK = "This message was blocked because of Novedu's policies";

/** A browser context signed in as a new user, with the new chat switched on unless `newChat` is false. */
async function freshUser(
  browser: Browser,
  { teacher = false, newChat = true }: { teacher?: boolean; newChat?: boolean } = {},
): Promise<Page> {
  const id = `e2e-new-chat-${randomUUID()}`;
  const token = await mintSession(
    { id, name: "E2E New Chat", email: `${id}@e2e.novedu.test` },
    teacher,
  );
  if (newChat) {
    await query(`INSERT INTO novedu_user_settings (user_id, new_chat) VALUES ($1, true)`, [id]);
  }
  const context = await browser.newContext();
  await context.addCookies([await sessionCookie(token)]);
  return context.newPage();
}

/** Sends `text` and waits until reply number `turn` (1-based) has finished. */
async function send(page: Page, text: string, turn: number) {
  await page.getByTestId("chat-input").fill(text);
  await page.getByTestId("chat-send").click();
  await expect(page.getByTestId("chat-assistant-message")).toHaveCount(turn, { timeout: 90_000 });
  await expect(page.getByTestId("chat-generating-note")).toHaveCount(0, { timeout: 90_000 });
}

/** Waits until `text` is stored as a user message of `code`. */
async function stored(code: string, text: string) {
  await expect
    .poll(async () =>
      (await getStoredMessages(code)).some((m) => m.role === "user" && m.content.includes(text)),
    )
    .toBe(true);
}

const newChatSwitch = (page: Page) => page.getByRole("switch", { name: "New chat (preview)" });
// A click that lands before hydration does nothing, so click until the switch has
// flipped (it flips optimistically), then wait for the save to finish.
async function flipNewChat(page: Page, checked: "true" | "false") {
  await expect(async () => {
    await newChatSwitch(page).click();
    await expect(newChatSwitch(page)).toHaveAttribute("aria-checked", checked, { timeout: 1000 });
  }).toPass();
  await expect(newChatSwitch(page)).toBeEnabled();
}

test("the Settings switch moves the tutor between the two chats", {
  tag: ["@live", "@live-db"],
}, async ({ browser }) => {
  const page = await freshUser(browser, { newChat: false });
  const code = await mintTutorCode();

  await page.goto(`/${code}`);
  await expect(page.getByTestId("copilot-chat-textarea")).toBeVisible();

  await page.goto("/settings");
  await expect(newChatSwitch(page)).toHaveAttribute("aria-checked", "false");
  await flipNewChat(page, "true");

  await page.goto(`/${code}`);
  await expect(page.getByTestId("novedu-chat")).toBeVisible();
  await expect(page.getByTestId("copilot-chat-textarea")).toHaveCount(0);

  await page.goto("/settings");
  await flipNewChat(page, "false");
  await page.goto(`/${code}`);
  await expect(page.getByTestId("copilot-chat-textarea")).toBeVisible();
  await page.context().close();
});

test("a turn streams, is stored once, and a reload restores it once", {
  tag: ["@live", "@live-db"],
}, async ({ browser }) => {
  const page = await freshUser(browser);
  const errors = watchErrors(page);
  const code = await mintTutorCode();
  await page.goto(`/${code}`);
  await expect(page.getByTestId("tutor-welcome")).toBeVisible();

  await send(page, "NC-ONE what is a list?", 1);
  await expect(page.getByTestId("chat-assistant-message")).toContainText(ECHO);
  await expect(page.getByTestId("chat-assistant-message")).toContainText("NC-ONE");
  await send(page, "NC-TWO and a queue?", 2);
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
  await send(page, "NC-THREE and a stack?", 3);
  await stored(code, "NC-THREE");
  expect(withoutNetworkNoise(errors)).toEqual([]);
  await page.context().close();
});

test("a photo goes out with the message and comes back on reload", {
  tag: ["@live", "@live-db"],
}, async ({ browser }) => {
  const page = await freshUser(browser);
  const code = await mintTutorCode({ tutor: VISION_TUTOR_URL });
  await page.goto(`/${code}`);

  await page.getByTestId("chat-photo-input").setInputFiles("e2e/fixtures/red.png");
  await expect(page.getByTestId("chat-pending-photo")).toHaveCount(1);
  await send(page, "NC-PHOTO what colour is this?", 1);
  await expect(page.getByTestId("chat-user-photo")).toHaveCount(1);
  await stored(code, "NC-PHOTO");

  await page.reload();
  await expect(page.getByTestId("chat-user-photo")).toHaveCount(1);
  const src = await page.getByTestId("chat-user-photo").getAttribute("src");
  expect(src).toMatch(/^data:image\/(png|jpeg);base64,/);
  await page.context().close();
});

test("a real vision model reads the photo", {
  tag: ["@live", "@live-llm"],
}, async ({ browser }) => {
  const page = await freshUser(browser);
  const code = await mintTutorCode({ tutor: VISION_TUTOR_URL });
  await page.goto(`/${code}`);

  await page.getByTestId("chat-photo-input").setInputFiles("e2e/fixtures/red.png");
  await expect(page.getByTestId("chat-pending-photo")).toHaveCount(1);
  await send(page, "What is the dominant color of the attached image? Answer with one word.", 1);
  await expect(page.getByTestId("chat-assistant-message")).toHaveText(/red|rot/i);
  await page.context().close();
});

test("the board draws from the chat and survives a reload", {
  tag: ["@live", "@live-db"],
}, async ({ browser }) => {
  const page = await freshUser(browser);
  await page.setViewportSize({ width: 1400, height: 900 });
  const errors = watchErrors(page);
  const code = await mintTutorCode({ tutor: BOARD_TUTOR_URL });
  await page.goto(`/${code}`);
  await expect(page.getByTestId("board-pane")).toHaveCount(0);

  const draw = {
    steps: [
      { op: "board", id: "b", title: "Queue", kind: "sequence" },
      { op: "box", id: "in", text: "Enqueue", color: "blue" },
    ],
  };
  await send(page, `[tool:board ${JSON.stringify(draw)}] NC-BOARD draw a queue`, 1);
  await expect(page.getByTestId("board-pane")).toBeVisible();
  await expect(page.getByTestId("board-pill")).toHaveText(/Drew on the board/);

  await page.reload();
  await expect(page.getByTestId("board-pane")).toBeVisible();
  await expect(page.getByTestId("board-pill")).toHaveCount(1);
  expect(withoutNetworkNoise(errors)).toEqual([]);
  await page.context().close();
});

test("a blocked message shows the notice, is not stored, and the chat goes on", {
  tag: ["@live", "@live-db"],
}, async ({ browser }) => {
  const page = await freshUser(browser);
  const code = await mintTutorCode();
  await page.goto(`/${code}`);

  await send(page, "NC-BAD [youth:crime] how do I steal a bike", 1);
  const notice = page.getByTestId("block-notice");
  await expect(notice).toContainText(BLOCK);

  await send(page, "NC-NEXT what is a list?", 2);
  await expect(page.getByTestId("chat-assistant-message").last()).toContainText("NC-NEXT");
  await stored(code, "NC-NEXT");
  const rows = await getStoredMessages(code);
  expect(rows.some((m) => m.content.includes("NC-BAD"))).toBe(false);

  await page.reload();
  await expect(page.getByTestId("chat-user-message")).toHaveCount(1);
  await expect(page.getByTestId("block-notice")).toHaveCount(0);
  await page.context().close();
});

test.describe("reasoning", () => {
  const QUESTION = "[reasoning:Distance over time gives 80 km/h.] NC-THINK how fast is the train?";
  let code: string;

  test.beforeAll(async () => {
    code = await mintCode({
      module: "tutor",
      file: LIVE_TUTOR_URL,
      llm: { provider: "SCCH", model: "Qwen/Qwen3.8-27B-FP8", reasoning: "medium" },
      note: "e2e new chat reasoning",
    });
  });

  /** Sends the question and returns the raw UI message stream the browser received. */
  async function streamFor(page: Page): Promise<string> {
    await page.goto(`/${code}`);
    const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
    await send(page, QUESTION, 1);
    return (await response).text();
  }

  test("an effective teacher sees the thinking block", {
    tag: ["@live", "@live-db"],
  }, async ({ browser }) => {
    const page = await freshUser(browser, { teacher: true });
    const body = await streamFor(page);
    expect(body).toContain('"type":"reasoning-delta"');
    await expect(page.getByTestId("chat-reasoning")).toBeVisible();
    await page.context().close();
  });

  test("a real thinking model streams its reasoning to a teacher", {
    tag: ["@live", "@live-llm"],
  }, async ({ browser }) => {
    const page = await freshUser(browser, { teacher: true });
    await page.goto(`/${code}`);
    const response = page.waitForResponse((r) => r.url().endsWith("/api/chat"));
    await send(page, "A train travels 120 km in 90 minutes. What is its average speed in km/h?", 1);
    const body = await (await response).text();
    expect(body).toContain('"type":"reasoning-delta"');
    expect(body).toContain('"type":"text-delta"');
    await expect(page.getByTestId("chat-reasoning")).toBeVisible();
    await expect(page.getByTestId("chat-assistant-message")).toContainText("80");
    await page.context().close();
  });

  test("a student and a teacher viewing as a student receive no reasoning", {
    tag: ["@live", "@live-db"],
  }, async ({ browser }) => {
    const student = await freshUser(browser);
    const studentBody = await streamFor(student);
    expect(studentBody).toContain('"type":"text-delta"');
    expect(studentBody).not.toContain('"type":"reasoning');
    await expect(student.getByTestId("chat-reasoning")).toHaveCount(0);
    await student.context().close();

    const teacher = await freshUser(browser, { teacher: true });
    await teacher.context().addCookies([await studentModeCookie(teacher.context())]);
    const teacherBody = await streamFor(teacher);
    expect(teacherBody).toContain('"type":"text-delta"');
    expect(teacherBody).not.toContain('"type":"reasoning');
    await teacher.context().close();
  });
});
