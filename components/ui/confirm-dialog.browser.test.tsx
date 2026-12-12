import { useState } from "react";
import { expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import { ConfirmDialog, type ConfirmResult } from "./confirm-dialog";
import "@/app/globals.css";

// The shared confirmation: it locks while the action runs, closes on success,
// and stays open with the message on a failure, a rejected call included.

function Harness({ onConfirm }: { onConfirm: () => Promise<ConfirmResult> }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Ask
      </button>
      <ConfirmDialog
        open={open}
        onClose={() => setOpen(false)}
        title="Delete it?"
        confirmLabel="Delete"
        pendingLabel="Deleting"
        destructive
        onConfirm={onConfirm}
      >
        It is gone for good.
      </ConfirmDialog>
    </>
  );
}

test("locks while the action runs, then closes on success", async () => {
  let finish!: (result: ConfirmResult) => void;
  const onConfirm = vi.fn(
    () =>
      new Promise<ConfirmResult>((resolve) => {
        finish = resolve;
      }),
  );
  const screen = await render(<Harness onConfirm={onConfirm} />);
  await screen.getByRole("button", { name: "Ask" }).click();
  await screen.getByRole("button", { name: "Delete" }).click();

  await expect.element(screen.getByRole("button", { name: "Deleting…" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Close" })).toBeDisabled();
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByText("It is gone for good.")).toBeVisible();

  finish({ ok: true });
  await expect.element(screen.getByText("It is gone for good.")).not.toBeVisible();
  expect(onConfirm).toHaveBeenCalledOnce();
});

test("a failure stays open with its message, which the next open no longer shows", async () => {
  const onConfirm = vi
    .fn<() => Promise<ConfirmResult>>()
    .mockResolvedValueOnce({ ok: false, message: "Not now." })
    .mockRejectedValueOnce(new Error("network down"));
  const screen = await render(<Harness onConfirm={onConfirm} />);
  await screen.getByRole("button", { name: "Ask" }).click();
  await screen.getByRole("button", { name: "Delete" }).click();
  await expect.element(screen.getByText("Not now.")).toBeVisible();

  await screen.getByRole("button", { name: "Delete" }).click();
  await expect.element(screen.getByText("That did not work. Please try again.")).toBeVisible();

  await screen.getByRole("button", { name: "Cancel" }).click();
  await screen.getByRole("button", { name: "Ask" }).click();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
});
