import { expect, test } from "@playwright/test";
import { mintTutorCode } from "./code.utils";
import { watchErrors } from "./page.utils";

// An activity is reachable only through a teacher's code (`/<code>`). These specs
// run as a STUDENT (project-default storage state).
//
// The checks below need no infrastructure and run in CI. The form's own
// validation is a component test (app/code-entry.browser.test.tsx). The
// rejection RENDERING (unknown/expired/not-started → the right heading + the
// window <time>) is covered by fast tests that need no database:
//   - the page's consumption of checkCode → app/[code]/page.unit.test.tsx
//   - the rejection components themselves → app/code-error.unit.test.tsx
// What remains here is one @live-db happy-path smoke that genuinely needs a minted
// code + a real database (no LLM — the composer renders without a model), so it runs
// in CI against the Postgres container as well as locally.

test("the root URL shows the code entry form", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle(/Novedu/);
  await expect(page.getByRole("heading", { name: "Welcome back, E2E" })).toBeVisible();
  await expect(page.getByLabel("Code")).toBeVisible();
  // No chat composer.
  await expect(page.getByTestId("chat-input")).toHaveCount(0);
});

test("a malformed code in the URL is rejected without a database lookup", async ({ page }) => {
  await page.goto("/definitely-not-a-code-because-it-is-far-too-long-to-be-one-ok");

  await expect(page.getByRole("heading", { name: "Unknown code" })).toBeVisible();
  await expect(page.getByTestId("chat-input")).toHaveCount(0);
});

test("a valid code opens the tutor chat for a student", { tag: ["@live", "@live-db"] }, async ({
  page,
}) => {
  const code = await mintTutorCode();
  const errors = watchErrors(page);
  await page.goto(`/${code}`);

  await expect(page.getByTestId("tutor-welcome")).toBeVisible();
  await expect(page.getByTestId("chat-input")).toBeEditable();
  expect(errors).toEqual([]);
});
