"use client";

import { type ReactNode, useState } from "react";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { FieldError } from "@/components/ui/field";

// The app's one "are you sure?" dialog, for an action that loses something. The
// caller owns whether it is open; the dialog owns the run: it locks itself while
// `onConfirm` works, closes on success, and stays open with the message on a
// failure, so the user can try again. A rejected `onConfirm` (a lost server
// action call) is a failure too.

export type ConfirmResult = { ok: boolean; message?: string };

const FAILED = "That did not work. Please try again.";

export function ConfirmDialog({
  open,
  onClose,
  title,
  confirmLabel,
  pendingLabel,
  destructive = false,
  onConfirm,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  confirmLabel: string;
  /** Shown while `onConfirm` runs, e.g. "Deleting". */
  pendingLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<ConfirmResult>;
  /** What the action costs, in a sentence or two. */
  children: ReactNode;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    // A stale error must not greet the user on the next open.
    setError(null);
    onClose();
  }

  async function confirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await onConfirm().catch((): ConfirmResult => ({ ok: false }));
    setPending(false);
    if (result.ok) close();
    else setError(result.message ?? FAILED);
  }

  return (
    <DialogShell
      open={open}
      onClose={close}
      locked={pending}
      title={title}
      size="fit"
      className="w-[min(32rem,92vw)]"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        <p>{children}</p>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant={destructive ? "destructiveOutline" : "outline"}
            onClick={confirm}
            disabled={pending}
          >
            {pending ? (
              <>
                <Spinner /> {pendingLabel}…
              </>
            ) : (
              confirmLabel
            )}
          </Button>
          <Button variant="outline" onClick={close} disabled={pending}>
            Cancel
          </Button>
        </div>
        {error ? <FieldError>{error}</FieldError> : null}
      </div>
    </DialogShell>
  );
}
