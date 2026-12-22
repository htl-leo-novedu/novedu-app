import { beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-react";

// The technical problem control (GH issue #297). The form it shares with ReportButton is
// covered in report-button.browser.test.tsx; here: its own wording, choices and action.

const submitProblemReport = vi.hoisted(() => vi.fn());
vi.mock("@/lib/report-actions", () => ({ submitProblemReport }));

import { ProblemButton } from "@/components/problem-button";

beforeEach(() => {
  submitProblemReport.mockReset().mockResolvedValue({ ok: true });
});

test("needs a duration, names the student's waiver, and sends the code with the choice", async () => {
  const screen = await render(<ProblemButton code="ABC123" />);
  await screen.getByRole("button", { name: "Technical problem" }).click();
  await expect.element(screen.getByText(/Reports are not anonymous.*your teacher/i)).toBeVisible();

  const send = screen.getByRole("button", { name: "Send report" });
  await expect.element(send).toBeDisabled();
  for (const name of ["30 minutes", "1 hour", "6 hours", "1 day", "Longer"]) {
    await expect.element(screen.getByRole("button", { name })).toBeVisible();
  }

  await screen.getByRole("button", { name: "6 hours" }).click();
  await screen.getByRole("textbox").fill("no response");
  await send.click();
  await expect.element(screen.getByText(/your teacher will take a look/i)).toBeVisible();
  expect(submitProblemReport).toHaveBeenCalledWith({
    code: "ABC123",
    duration: "6h",
    description: "no response",
  });
});
