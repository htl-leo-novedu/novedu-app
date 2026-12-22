"use client";

import { type ReactNode, useRef, useState } from "react";
import { ChevronDownIcon, XIcon } from "@/components/icons";
import { ActionMenu } from "@/components/list/action-menu";
import {
  type BulkAction,
  type BulkImpactResult,
  useListSelection,
} from "@/components/list/selection";
import { Spinner } from "@/components/spinner";
import { Button, buttonVariants } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";
import { cn } from "@/lib/utils";

// The lists' bulk-action bar: shown while at least one row is
// ticked. From `md` up it takes the toolbar's place at the toolbar's height (the
// caller hides the toolbar), with one button per action; on a phone it floats at
// the bottom of the screen and its actions sit behind an "Actions" sheet.
//
// An action is a server action over the selected ids. One with a `confirm` text
// asks first, in the shared ConfirmDialog, which then also shows a failure; one
// without runs at once and shows it in the bar. An `impact` is loaded into the open
// dialog, which cannot be confirmed before it is there. Success clears the selection and
// refreshes the page, a failure keeps the selection.

export interface BulkActionSpec {
  label: string;
  /** Shown while it runs, e.g. "Deleting". */
  pendingLabel: string;
  action: BulkAction;
  icon?: ReactNode;
  destructive?: boolean;
  /** Asks before it runs, saying what the action costs. */
  confirm?: string;
  /** With `confirm`: a server action naming what else goes, which the dialog lists. */
  impact?: (ids: string[]) => Promise<BulkImpactResult>;
}

export function BulkBar({ actions, itemNoun }: { actions: BulkActionSpec[]; itemNoun: string }) {
  const { selectedIds, pending, run, clear } = useListSelection();
  const [running, setRunning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // The action the dialog asks about. It stays after a Cancel, so that the dialog stays
  // mounted and its close hands the focus back to the button.
  const [confirming, setConfirming] = useState<BulkActionSpec | null>(null);
  const [asking, setAsking] = useState(false);
  // `null` while it loads (or the action has none).
  const [impact, setImpact] = useState<BulkImpactResult | null>(null);
  const impactRequest = useRef(0);
  const count = selectedIds.length;

  async function trigger(spec: BulkActionSpec) {
    setError(null);
    if (spec.confirm) {
      setConfirming(spec);
      setAsking(true);
      setImpact(null);
      if (spec.impact) {
        // A dialog closed and asked again must not get the older answer.
        const request = ++impactRequest.current;
        const result = await spec
          .impact(selectedIds)
          .catch((): BulkImpactResult => ({ ok: false }));
        if (request === impactRequest.current) setImpact(result);
      }
      return;
    }
    setRunning(spec.label);
    const result = await run(spec.action);
    setRunning(null);
    if (!result.ok) setError(result.message ?? "The action could not be completed. Try again.");
  }

  return (
    <section
      aria-label="Bulk actions"
      className="flex min-h-9 w-0 min-w-full flex-wrap items-center gap-x-3 gap-y-2 max-md:fixed max-md:inset-x-3 max-md:bottom-3 max-md:z-40 max-md:w-auto max-md:min-w-0 max-md:rounded-2xl max-md:border max-md:border-foreground/15 max-md:bg-background max-md:p-2 max-md:pl-4 max-md:shadow-lg"
    >
      <p className="text-sm font-semibold" aria-live="polite">
        {count} selected
      </p>
      <div className="flex flex-wrap items-center gap-2 max-md:hidden">
        {actions.map((spec) => (
          <Button
            key={spec.label}
            size="sm"
            variant={spec.destructive ? "destructiveOutline" : "outline"}
            disabled={pending}
            onClick={() => trigger(spec)}
          >
            {running === spec.label ? (
              <>
                <Spinner /> {spec.pendingLabel}…
              </>
            ) : (
              <>
                {spec.icon}
                {spec.label}
              </>
            )}
          </Button>
        ))}
      </div>
      <div className="ml-auto flex items-center gap-1">
        <span className="md:hidden">
          <ActionMenu
            label="Actions"
            triggerClassName={cn(buttonVariants({ variant: "outline", size: "sm" }))}
            items={actions.map((spec) => ({
              kind: "button" as const,
              label: running === spec.label ? `${spec.pendingLabel}…` : spec.label,
              icon: spec.icon,
              destructive: spec.destructive,
              onSelect: () => trigger(spec),
            }))}
          >
            {pending ? <Spinner /> : null}
            Actions
            <ChevronDownIcon />
          </ActionMenu>
        </span>
        <Button variant="link" className="max-md:hidden" onClick={clear} disabled={pending}>
          Clear selection
        </Button>
        <button
          type="button"
          className="inline-flex size-9 cursor-pointer items-center justify-center rounded-full hover:bg-foreground/5 md:hidden [&_svg]:size-4"
          onClick={clear}
          disabled={pending}
          aria-label="Clear selection"
        >
          <XIcon />
        </button>
      </div>
      {error ? <FieldError className="w-full">{error}</FieldError> : null}
      {confirming ? (
        <ConfirmDialog
          open={asking}
          onClose={() => setAsking(false)}
          title={`${confirming.label} ${count} ${count === 1 ? itemNoun : `${itemNoun}s`}?`}
          confirmLabel={confirming.label}
          pendingLabel={confirming.pendingLabel}
          destructive={confirming.destructive}
          confirmDisabled={confirming.impact !== undefined && !impact?.ok}
          onConfirm={() =>
            run(
              confirming.action,
              impact?.ok ? impact.impact?.items.map((item) => item.id) : undefined,
            )
          }
        >
          {confirming.impact ? <Impact result={impact} /> : null}
          <p>{confirming.confirm}</p>
        </ConfirmDialog>
      ) : null}
    </section>
  );
}

function Impact({ result }: { result: BulkImpactResult | null }) {
  if (result === null) {
    return (
      <p className="mb-3">
        <Spinner /> Checking what else is affected…
      </p>
    );
  }
  if (!result.ok) {
    return (
      <FieldError className="mb-3">
        {result.message ?? "It could not be checked what else is affected. Try again."}
      </FieldError>
    );
  }
  if (result.impact === null) return null;
  return (
    <div className="mb-3">
      <p className="font-semibold">{result.impact.warning}</p>
      <ul className="mt-2 max-h-48 list-disc overflow-y-auto pl-5 wrap-anywhere">
        {result.impact.items.map((item) => (
          <li key={item.id}>{item.label}</li>
        ))}
      </ul>
    </div>
  );
}
