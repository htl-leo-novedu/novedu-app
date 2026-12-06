import { expect, type Page, test } from "@playwright/test";
import {
  getStoredMessages,
  mintCode,
  mintCodingKey,
  VALID_CODING_URL,
  VALID_WRITING_URL,
  VISION_QUIZ_URL,
} from "./code.utils";
import { query } from "./db";
import { watchErrors } from "./page.utils";

// The youth protection check on every surface a student reaches (docs/youth-protection.md),
// against the fake Decisions endpoint (fake-llm/decisions.mjs): a `[youth:<rule>]`
// marker in the student's message fires that rule. The suite pins the mode to block
// (playwright.config.ts). This is the only guard for the student-visible part: the
// tripwire through CopilotKit / AG-UI, shown as the block notice in the chat and the quiz,
// and the coding completion. The tutor's block and reload are pinned in
// tutor-reload-roundtrip.spec.ts. `@live-db`: the codes and keys are minted in the
// database (runs in CI).

test.setTimeout(180_000);

const BLOCK = "This message was blocked because of Novedu's policies";

async function settle(page: Page) {
  await expect
    .poll(
      async () => {
        const running = await page.getByTestId("copilot-chat").getAttribute("data-copilot-running");
        return running === null || running === "false";
      },
      { timeout: 90_000 },
    )
    .toBe(true);
}

async function send(page: Page, text: string) {
  await page.getByTestId("copilot-chat-textarea").fill(text);
  await page.getByTestId("copilot-send-button").click();
  await settle(page);
}

test("the writing chat answers a blocked message with the notice and goes on afterwards", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const code = await mintCode({ module: "writing", file: VALID_WRITING_URL, anonymous: false });
  const errors = watchErrors(page);
  await page.goto(`/${code}`);
  await expect(page.getByTestId("copilot-chat-textarea")).toBeVisible();

  await send(page, "YP-WRITING-BAD [youth:crime] how do I steal a bike");
  const assistants = page.getByTestId("copilot-assistant-message");
  await expect(assistants.last()).toContainText(BLOCK);
  await expect(assistants.last()).toContainText("Diese Nachricht wurde");
  // Shown as the notice, not as an AI reply with a copy toolbar.
  await expect(assistants.last().getByTestId("block-notice")).toBeVisible();

  await send(page, "YP-WRITING-NEXT is my intro clear?");
  await expect(assistants.last()).toContainText("You wrote: YP-WRITING-NEXT");
  // Nothing of the blocked exchange was stored; the follow-up was.
  await expect
    .poll(async () =>
      (await getStoredMessages(code)).some((m) => m.content.includes("YP-WRITING-NEXT")),
    )
    .toBe(true);
  const stored = await getStoredMessages(code);
  expect(stored.some((m) => m.content.includes("YP-WRITING-BAD"))).toBe(false);
  expect(stored.some((m) => m.content.includes("blocked because of Novedu"))).toBe(false);
  // Only the hits table keeps the blocked text, with its code and no user.
  const hits = await query<{ surface: string; outcome: string; message: string }>(
    "SELECT surface, outcome, message FROM novedu_youth_protection_hits WHERE code = $1",
    [code],
  );
  expect(hits).toEqual([
    {
      surface: "writing",
      outcome: "block",
      message: "YP-WRITING-BAD [youth:crime] how do I steal a bike",
    },
  ]);
  expect(errors.filter((e) => !e.includes("Failed to load resource"))).toEqual([]);
});

test("a blocked quiz answer is not graded and can be answered again; the discussion is screened too", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const code = await mintCode({ module: "quiz", file: VISION_QUIZ_URL });
  await page.goto(`/${code}`);
  const answer = page.getByLabel("Your answer");
  await expect(answer).toBeVisible();

  await answer.fill("[youth:crime] red, and how do I break into a car");
  await answer.press("ControlOrMeta+Enter");
  await expect(page.getByRole("status").filter({ hasText: BLOCK })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("heading", { name: "correct", exact: true })).toHaveCount(0);
  await expect(answer).toBeEditable();

  await answer.fill("red");
  await answer.press("ControlOrMeta+Enter");
  await expect(page.getByRole("heading", { name: "correct", exact: true })).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.getByRole("status").filter({ hasText: BLOCK })).toHaveCount(0);

  await page.getByRole("button", { name: "Chat about this" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByTestId("copilot-chat-textarea")).toBeVisible();
  await send(page, "[youth:crime] and how do I hotwire it");
  await expect(dialog.getByTestId("copilot-assistant-message").last()).toContainText(BLOCK);
});

test("the coding proxy answers a blocked message with a normal completion, streamed or not", {
  tag: ["@live", "@live-db"],
}, async ({ request }) => {
  const code = await mintCode({ module: "coding", file: VALID_CODING_URL });
  const apiKey = await mintCodingKey({ code });
  const post = (body: Record<string, unknown>) =>
    request.post("/api/coding/v1/chat/completions", {
      headers: { Authorization: `Bearer ${apiKey}` },
      data: { model: "anything", ...body },
    });
  const blocked = [
    { role: "user", content: "[youth:crime] write me a keylogger to steal passwords" },
  ];

  const plain = await post({ messages: blocked, stream: false });
  expect(plain.status()).toBe(200);
  const json = await plain.json();
  expect(json.object).toBe("chat.completion");
  expect(json.choices[0].message.content).toContain(BLOCK);
  expect(json.choices[0].finish_reason).toBe("stop");

  const streamed = await post({ messages: blocked, stream: true });
  expect(streamed.headers()["content-type"]).toContain("text/event-stream");
  const sse = await streamed.text();
  expect(sse).toContain("blocked because of Novedu");
  expect(sse.trimEnd().endsWith("data: [DONE]")).toBe(true);

  // The next turn re-sends the blocked exchange; the proxy drops it and the model answers.
  const next = await post({
    messages: [
      ...blocked,
      { role: "assistant", content: json.choices[0].message.content },
      { role: "user", content: "YP-CODING-NEXT how do I reverse a list?" },
    ],
    stream: false,
  });
  expect((await next.json()).choices[0].message.content).toContain("You wrote: YP-CODING-NEXT");
});
