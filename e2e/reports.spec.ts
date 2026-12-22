import { type BrowserContext, expect, type Page, test } from "@playwright/test";
import { TEACHER_STORAGE_STATE } from "./auth.constants";
import { mintTutorCode } from "./code.utils";
import { FIXTURES_BASE } from "./fixtures.constants";
import { deleteTicked, openFilters } from "./list.utils";

// @live-db end-to-end for the "report conversation" feature (GH issue #24): a
// student flags a chat conversation to their teacher, and the teacher works the
// report through its inbox lifecycle (open → resolved → reopened → deleted). It
// needs the real database (minted code row + the written `novedu_reports` row +
// the teacher inbox's DB-side filtering) but NEVER the LLM: a report can
// reference a ZERO-MESSAGE thread by design, so the chat page only has to render
// — no message is ever sent, nothing calls the model. Hence it is tagged
// `@live-db` (NOT `@live-llm`) and runs in CI against the SQL container.
//
// The chat path is the only one this spec covers. The QUIZ-answer report path
// cannot be reached without a graded answer, and grading calls the LLM (the
// `quizEvaluator` agent, answered by the fake LLM in e2e) — out of scope here.
//
// Roles: the default chromium project runs as the STUDENT (its storageState),
// which files the report. The teacher half opens a SEPARATE browser context with
// the TEACHER storageState (the same pattern student-mode.spec.ts uses). The code
// is minted with `created_by = "e2e-test-suite"` (mintTutorCode), which is NOT the
// signed-in teacher's id, so the inbox is always visited with `mine=0` to defeat
// the default "my codes" filter.

// Open the teacher inbox at a specific status, always with mine=0 (the code's
// creator is the e2e mint identity, not the signed-in teacher) and the run's
// unique marker as the DB-side text filter so only this run's row can match.
async function gotoInbox(page: Page, status: "open" | "all", marker: string): Promise<void> {
  await page.goto(`/reports?mine=0&status=${status}&q=${encodeURIComponent(marker)}`);
}

test("student reports a conversation and the teacher resolves, reopens, and deletes it", {
  tag: ["@live", "@live-db"],
}, async ({ page, browser }) => {
  const marker = `e2e-report-${Date.now()}`;
  // The default fixture tutor pins the fake `test-model`; a zero-message report
  // never touches it, so this is deliberately NOT the live-model tutor.
  const code = await mintTutorCode({ note: `e2e report code ${Date.now()}` });

  // ---------------------------------------------------------------------------
  // STUDENT — open the chat and file a report (no message is ever sent)
  // ---------------------------------------------------------------------------
  await page.goto(`/${code}`);
  // The chat surface renders; a report can reference this zero-message thread.
  await expect(page.getByTestId("chat-input")).toBeVisible({ timeout: 60_000 });

  // Open the report dialog.
  await page.getByRole("button", { name: "Report" }).click();
  const form = page.getByRole("dialog");

  // The MANDATORY attribution notice — reports waive anonymity — must be shown.
  await expect(form.getByText(/Reports are not anonymous/i)).toBeVisible();

  // Pick the urgent "Holy sh.." reaction, add a uniquely-markered description,
  // and submit.
  await form.getByRole("button", { name: "Holy sh.." }).click();
  await form.getByLabel(/What happened/i).fill(`${marker} the tutor said something wild`);
  // Ctrl/⌘+Enter in the description sends, like "Send report" (lib/keyboard-shortcuts.ts).
  await form.getByLabel(/What happened/i).press("ControlOrMeta+Enter");

  // Success / thank-you state.
  await expect(form.getByText(/your teacher will take a look/i)).toBeVisible();

  // ---------------------------------------------------------------------------
  // TEACHER — a separate context with the teacher session
  // ---------------------------------------------------------------------------
  const teacherContext: BrowserContext = await browser.newContext({
    storageState: TEACHER_STORAGE_STATE,
  });
  const teacher = await teacherContext.newPage();
  try {
    // The report is visible in the default OPEN view (mine=0 to see another
    // creator's code). The DB-side `q=` filter still matches on the description,
    // so the marker narrows the list to this run's row — even though the
    // description is not a visible list column.
    await gotoInbox(teacher, "open", marker);
    // This run's report is the only one on its code. The marker itself is in no cell.
    const reportRow = teacher
      .getByRole("row")
      .filter({ has: teacher.locator(`a[href="/codes/${code}"]`) });
    await expect(reportRow).toHaveCount(1);
    // The urgent reaction badge (its label is "Holy sh..").
    await expect(reportRow).toContainText("Holy sh..");
    // The transcript action carries `?from=reports` so the transcript page shows
    // "Back to reports" instead of "Back to stats".
    await expect(reportRow.getByRole("link", { name: "Open transcript" })).toHaveAttribute(
      "href",
      new RegExp(`^/codes/${code}/c/.+from=reports`),
    );

    // The full description is not a list column — open the detail dialog
    // and assert the marker text is shown there instead.
    await reportRow.getByRole("button", { name: "View details" }).click();
    const dialog = teacher.getByRole("dialog");
    await expect(dialog).toContainText(marker);
    // Close the dialog before continuing the lifecycle.
    await dialog.getByRole("button", { name: "Close" }).click();
    await expect(dialog).toBeHidden();

    // Select the row → "Mark resolved" → it leaves the OPEN working set.
    await teacher.getByRole("checkbox", { name: /^Select chat report/ }).check();
    await teacher.getByRole("button", { name: /Mark resolved/i }).click();
    await expect(reportRow).toHaveCount(0);

    // It appears in the RESOLVED view instead, reached through the filter panel from the
    // default inbox (my codes, open).
    await teacher.goto(`/reports?q=${encodeURIComponent(marker)}`);
    await openFilters(teacher);
    await teacher.getByRole("button", { name: "All codes" }).click();
    await teacher.getByRole("button", { name: "Resolved", exact: true }).click();
    await teacher.getByRole("button", { name: "Apply" }).click();
    await expect(reportRow).toHaveCount(1);
    await expect(reportRow).toContainText(/resolved/i);

    // Reopen it → it leaves the RESOLVED view.
    await teacher.getByRole("checkbox", { name: /^Select chat report/ }).check();
    await teacher.getByRole("button", { name: /Reopen/i }).click();
    await expect(reportRow).toHaveCount(0);

    // Back in the OPEN view, delete it for good (confirm dialog).
    await gotoInbox(teacher, "open", marker);
    await expect(reportRow).toHaveCount(1);
    await teacher.getByRole("checkbox", { name: /^Select chat report/ }).check();
    await deleteTicked(teacher, "Delete 1 report?");
    await expect(reportRow).toHaveCount(0);

    // Gone everywhere: the ALL view does not show it either.
    await gotoInbox(teacher, "all", marker);
    await expect(reportRow).toHaveCount(0);
  } finally {
    await teacherContext.close();
  }
});

test("student reports a technical problem on an activity that does not load; the teacher sees it", {
  tag: ["@live", "@live-db"],
}, async ({ page, browser }) => {
  const marker = `e2e-problem-${Date.now()}`;
  const code = await mintTutorCode({
    note: `e2e problem code ${Date.now()}`,
    // The fixtures server answers 404: the activity does not load, the code stays valid.
    tutor: `${FIXTURES_BASE}/tutors/missing.yaml`,
  });

  await page.goto(`/${code}`);
  await expect(page.getByText("This tutor cannot be loaded")).toBeVisible();
  await page.getByRole("button", { name: "Technical problem" }).click();
  const form = page.getByRole("dialog");
  await expect(form.getByText(/Reports are not anonymous/i)).toBeVisible();
  await form.getByRole("button", { name: "1 hour" }).click();
  await form.getByLabel(/What happened/i).fill(marker);
  await form.getByRole("button", { name: "Send report" }).click();
  await expect(form.getByText(/your teacher will take a look/i)).toBeVisible();

  const teacherContext = await browser.newContext({ storageState: TEACHER_STORAGE_STATE });
  try {
    const teacher = await teacherContext.newPage();
    await gotoInbox(teacher, "open", marker);
    const reportRow = teacher
      .getByRole("row")
      .filter({ has: teacher.locator(`a[href="/codes/${code}"]`) });
    await expect(reportRow).toContainText("technical problem");
    await expect(reportRow).toContainText("1 hour");
    await teacher.getByRole("checkbox", { name: /^Select technical problem report/ }).check();
    await deleteTicked(teacher, "Delete 1 report?");
    await expect(reportRow).toHaveCount(0);
  } finally {
    await teacherContext.close();
  }
});
