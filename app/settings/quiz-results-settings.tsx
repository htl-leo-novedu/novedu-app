"use client";

import { useId, useState } from "react";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { FieldError } from "@/components/ui/field";
import { Switch } from "@/components/ui/switch";
import { deleteMyQuizResults, updateUserSettings } from "@/lib/user-settings-actions";

// The Settings page's "Quiz results" section: the switch behind the Finish
// page's "Always", and the student's saved results with a confirmed delete.
// The switch updates optimistically and rolls back with a message when the
// save fails — also when the call itself is lost (a rejected server action);
// deleting results never revokes an earned badge.

const SAVE_FAILED = "Your settings could not be saved right now. Please try again.";
const DELETE_FAILED = "Your saved results could not be deleted right now. Please try again.";

export function QuizResultsSettings({
  initialSaveQuizResults,
  initialSaved,
}: {
  initialSaveQuizResults: boolean;
  initialSaved: number;
}) {
  const [on, setOn] = useState(initialSaveQuizResults);
  const [switching, setSwitching] = useState(false);
  const [saved, setSaved] = useState(initialSaved);
  const [error, setError] = useState<string | null>(null);
  const labelId = useId();
  const noticeId = useId();

  async function toggle() {
    if (switching) return;
    const next = !on;
    setOn(next);
    setSwitching(true);
    setError(null);
    const result = await updateUserSettings({ saveQuizResults: next }).catch(() => ({
      ok: false as const,
      message: SAVE_FAILED,
    }));
    setSwitching(false);
    if (!result.ok) {
      setOn(!next);
      setError(result.message);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <span id={labelId} className="text-sm font-medium">
            Save my quiz results for my personal statistics
          </span>
          <p id={noticeId} className="text-sm text-foreground/65">
            Saved results give you medals, retake reminders and quiz badges on your start page. Only
            you can see them — your teacher cannot.
          </p>
        </div>
        <Switch
          checked={on}
          aria-labelledby={labelId}
          aria-describedby={noticeId}
          disabled={switching}
          onClick={toggle}
        />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-foreground/10 pt-4">
        <p className="text-sm" data-testid="saved-results">
          {saved === 0
            ? "You have no saved quiz results."
            : `You have ${saved.toLocaleString("en")} saved quiz result${saved === 1 ? "" : "s"}.`}
        </p>
        <DeleteResultsButton
          disabled={saved === 0}
          onDeleted={() => setSaved(0)}
          onError={setError}
        />
      </div>

      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}

function DeleteResultsButton({
  disabled,
  onDeleted,
  onError,
}: {
  disabled: boolean;
  onDeleted: () => void;
  onError: (message: string | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function close() {
    setOpen(false);
    setPending(false);
    setError(null);
  }

  async function onConfirm() {
    if (pending) return;
    setPending(true);
    setError(null);
    const result = await deleteMyQuizResults().catch(() => ({
      ok: false as const,
      message: DELETE_FAILED,
    }));
    setPending(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    close();
    onError(null);
    onDeleted();
  }

  return (
    <>
      <Button
        variant="destructiveOutline"
        size="sm"
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        Delete my saved results
      </Button>
      <DialogShell
        open={open}
        onClose={close}
        title="Delete your saved quiz results?"
        size="fit"
        className="w-[min(32rem,92vw)]"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          <p>
            Your medals and retake reminders start over. Badges you have already earned stay. This
            cannot be undone.
          </p>
          <div className="flex items-center gap-3">
            <Button variant="destructiveOutline" onClick={onConfirm} disabled={pending}>
              {pending ? (
                <>
                  <Spinner /> Deleting…
                </>
              ) : (
                "Delete"
              )}
            </Button>
            <Button variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
          </div>
          {error ? <FieldError>{error}</FieldError> : null}
        </div>
      </DialogShell>
    </>
  );
}
