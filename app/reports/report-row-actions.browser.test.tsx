import { afterEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-react";
// The component project loads no global CSS — the overflow measurement below
// needs the real utilities or the UA stylesheet answers it vacuously (see
// docs/testing.md).
import "@/app/globals.css";

vi.mock("next/link", () => import("@/tests/mocks/next-link"));

import { type ReportDetail, ReportRowActions } from "@/app/reports/report-row-actions";

// The teacher-facing report-detail dialog shows UNTRUSTED student text
// (description, quiz answer) plus markdown-rendered question/feedback. A long
// unbroken token must wrap inside the dialog: unwrapped it would widen the
// content to thousands of px, and DIALOG_BODY's `overflow-y-auto` (which computes
// overflow-x to auto) would show a horizontal scrollbar. `wrap-anywhere` keeps
// the body's scrollWidth at its clientWidth, asserted on real CSS in a real browser.

// Long enough that, unwrapped, it dwarfs the 48rem dialog.
const LONG_TOKEN = "A".repeat(400);

const LABEL = "quiz answer report from Student Name";

afterEach(async () => {
  await page.viewport(1280, 800);
});

const baseReport: ReportDetail = {
  kind: "quiz-answer",
  reaction: "bad",
  duration: null,
  resolved: false,
  createdSeconds: 1_756_100_000,
  reporter: "Student Name",
  reporterId: "oid-1",
  description: `description ${LONG_TOKEN}`,
  code: "abc123",
  codeNote: null,
  threadId: null,
  questionText: `question ${LONG_TOKEN}`,
  answerText: `answer **not markdown** ${LONG_TOKEN}`,
  feedbackText: `feedback ${LONG_TOKEN}`,
  verdict: "incorrect",
  hadImages: false,
};

async function openDialog(report: ReportDetail) {
  // The real mount point: the /reports list renders the actions (and thus the
  // dialog, a DOM sibling) inside the actions cell, which is `whitespace-nowrap`.
  // The top layer does not break inheritance, so the dialog shell must reset it
  // to `whitespace-normal` or no prose wraps.
  const screen = await render(
    <div className="whitespace-nowrap">
      <ReportRowActions report={report} label={LABEL} />
    </div>,
  );
  await screen.getByRole("button", { name: "View details" }).click();
  const dialog = screen.container.querySelector("dialog") as HTMLDialogElement;
  expect(dialog.open).toBe(true);
  const body = dialog.querySelector(".overflow-y-auto") as HTMLElement;
  expect(body).not.toBeNull();
  return { screen, dialog, body };
}

test("long unbroken student text wraps — the dialog body never scrolls horizontally", async () => {
  const { body } = await openDialog(baseReport);

  // Every field carries the long token (plain paragraphs AND the markdown
  // question/feedback); all of it must wrap inside the body's width.
  expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth + 1);
});

test("the student's answer renders as PLAIN text, never through markdown", async () => {
  const { screen } = await openDialog(baseReport);

  // The literal `**not markdown**` must survive: the answer is untrusted free
  // text and bypasses the markdown pipeline by design (trust boundary in
  // report-row-actions.tsx).
  await expect.element(screen.getByText(/answer \*\*not markdown\*\*/)).toBeVisible();
});

test("a chat report links its transcript, tagged so the way back leads to the inbox", async () => {
  const chat: ReportDetail = { ...baseReport, kind: "chat", threadId: "thread-1" };
  const { screen, dialog } = await openDialog(chat);
  const href = "/codes/abc123/c/thread-1?from=reports";
  expect(dialog.querySelector(`a[href="${href}"]`)).not.toBeNull();
  await screen.getByRole("button", { name: "Close" }).click();
  await expect
    .element(screen.getByRole("link", { name: "Open transcript" }))
    .toHaveAttribute("href", href);
});

test("a quiz report offers no transcript", async () => {
  const screen = await render(<ReportRowActions report={baseReport} label={LABEL} />);
  await expect.element(screen.getByRole("button", { name: "View details" })).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open transcript" }))
    .not.toBeInTheDocument();
});

test("a technical problem shows its duration and description, and no quiz fields", async () => {
  const { screen, dialog } = await openDialog({
    ...baseReport,
    kind: "problem",
    reaction: null,
    duration: "6h",
    description: "The tutor does not **respond**",
    questionText: null,
    answerText: null,
    feedbackText: null,
    verdict: null,
  });
  await expect.element(screen.getByText("Lasted so far")).toBeVisible();
  await expect.element(screen.getByText("6 hours")).toBeVisible();
  await expect.element(screen.getByText("The tutor does not **respond**")).toBeVisible();
  expect(dialog.textContent).not.toContain("Reaction");
  expect(dialog.textContent).not.toContain("Student answer");
  expect(dialog.textContent).not.toContain("Open transcript");
});

test("on a phone the menu opens the details; closing returns the focus to the menu button", async () => {
  await page.viewport(390, 800);
  const screen = await render(<ReportRowActions report={baseReport} label={LABEL} />);
  expect(screen.container.querySelector("dialog")).toBeNull();
  const trigger = screen.getByRole("button", { name: `Actions for ${LABEL}` });
  await trigger.click();
  await screen.getByRole("menuitem", { name: "View details" }).click();
  await expect.element(screen.getByRole("dialog")).toBeVisible();
  await screen.getByRole("button", { name: "Close" }).click();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(trigger).toHaveFocus();
});
