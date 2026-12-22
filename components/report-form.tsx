"use client";

import { type ReactNode, useId, useState } from "react";
import { Spinner } from "@/components/spinner";
import { ATTRIBUTION_NOTICE } from "@/components/ui/attribution-notice";
import { Button } from "@/components/ui/button";
import { DialogShell } from "@/components/ui/dialog-shell";
import { Field, FieldError, FieldLabel, FieldSuccess } from "@/components/ui/field";
import { onModEnter, SUBMIT_KEYSHORTCUTS, useShortcutHint } from "@/lib/keyboard-shortcuts";
import type { SubmitReportResult } from "@/lib/report-actions";
import { REPORT_DESCRIPTION_MAX } from "@/lib/report-types";
import { cn } from "@/lib/utils";

// The one student-facing report form, behind both buttons: `ReportButton` (an AI
// conversation or answer) and `ProblemButton` (a technical problem). The trigger opens
// a dialog with one required choice, an optional capped description, and the MANDATORY
// attribution notice — reports are attributed to the reporting student even on
// anonymous codes (a voluntary waiver, docs/reports.md), so the form says so plainly.
//
// The server actions behind `submit` never trust this form (lib/report-actions.ts).

export interface ReportChoice<T extends string> {
  value: T;
  label: string;
  /** Styled red: the urgent reaction. */
  urgent?: boolean;
}

function choiceClass(urgent: boolean, selected: boolean): string {
  const base =
    "inline-flex h-8 cursor-pointer items-center rounded-full border px-3 font-semibold text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2";
  if (urgent) {
    return cn(
      base,
      selected
        ? "border-destructive bg-destructive text-background"
        : "border-destructive/45 text-destructive not-disabled:hover:bg-destructive/10",
    );
  }
  return cn(
    base,
    selected
      ? "border-primary bg-primary text-primary-foreground"
      : "border-foreground/25 text-foreground not-disabled:hover:bg-foreground/5",
  );
}

export function ReportForm<T extends string>({
  trigger,
  title,
  intro,
  notice,
  legend,
  choices,
  submit,
  className,
}: {
  /** The content of the button that opens the form. */
  trigger: ReactNode;
  title: string;
  /** What this form is for, above the notice. */
  intro?: string;
  notice: string;
  legend: string;
  choices: readonly ReportChoice<T>[];
  submit: (choice: T, description: string) => Promise<SubmitReportResult>;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<T | null>(null);
  const [description, setDescription] = useState("");
  const [pending, setPending] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const descriptionId = useId();
  const submitHint = useShortcutHint("submit");

  function close() {
    setOpen(false);
    // Reset so reopening (or a second report on the same target) starts clean.
    setChoice(null);
    setDescription("");
    setPending(false);
    setSubmitted(false);
    setError(null);
  }

  async function onSubmit() {
    if (!choice || pending) return;
    setPending(true);
    setError(null);
    const result = await submit(choice, description);
    setPending(false);
    if (result.ok) setSubmitted(true);
    else setError(result.message);
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className={cn("text-foreground/70", className)}
        onClick={() => setOpen(true)}
      >
        {trigger}
      </Button>

      <DialogShell
        open={open}
        onClose={close}
        title={title}
        size="fit"
        className="w-[min(32rem,92vw)]"
      >
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
          {submitted ? (
            <FieldSuccess>Thanks — your teacher will take a look.</FieldSuccess>
          ) : (
            <>
              {intro ? <p className="text-sm">{intro}</p> : null}

              {/* MANDATORY, visually prominent: reports waive anonymity. */}
              <p className={ATTRIBUTION_NOTICE}>{notice}</p>

              <fieldset className="m-0 flex flex-col gap-1.5 border-0 p-0">
                <legend className="mb-1.5 text-xs font-semibold text-foreground/70">
                  {legend}
                </legend>
                <div className="flex flex-wrap gap-2">
                  {choices.map(({ value, label, urgent = false }) => {
                    const selected = choice === value;
                    return (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={selected}
                        className={choiceClass(urgent, selected)}
                        onClick={() => setChoice(value)}
                        disabled={pending}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </fieldset>

              <Field>
                <FieldLabel htmlFor={descriptionId}>What happened? (optional)</FieldLabel>
                <textarea
                  id={descriptionId}
                  className="min-h-24 w-full resize-y rounded-lg border border-foreground/25 bg-background px-3 py-2 text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                  value={description}
                  maxLength={REPORT_DESCRIPTION_MAX}
                  onChange={(event) => setDescription(event.target.value)}
                  onKeyDown={onModEnter(onSubmit)}
                  aria-keyshortcuts={SUBMIT_KEYSHORTCUTS}
                  disabled={pending}
                  placeholder="Add anything that would help your teacher understand…"
                />
                <p className="text-right text-xs text-foreground/55">
                  {description.length} / {REPORT_DESCRIPTION_MAX}
                </p>
              </Field>

              <div className="flex items-center gap-3">
                <Button
                  onClick={onSubmit}
                  title={`Send report (${submitHint})`}
                  disabled={!choice || pending}
                >
                  {pending ? (
                    <>
                      <Spinner /> Sending…
                    </>
                  ) : (
                    "Send report"
                  )}
                </Button>
              </div>

              {error ? <FieldError>{error}</FieldError> : null}
            </>
          )}
        </div>
      </DialogShell>
    </>
  );
}
