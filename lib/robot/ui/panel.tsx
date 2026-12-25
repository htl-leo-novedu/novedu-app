"use client";

import { type PointerEvent, type ReactNode, useSyncExternalStore } from "react";
import { cn } from "@/lib/utils";
import type { RobotSession } from "../session/session";

// What the three panels of the robot page share.

/** Re-renders on every change of files, chat or mission. */
export function useSession(session: RobotSession) {
  useSyncExternalStore(session.subscribe, session.getVersion);
}

/** Re-renders with the moving robot, about 30 times a second. */
export function useSessionFrame(session: RobotSession) {
  useSyncExternalStore(session.subscribeFrame, session.getFrame);
}

const FOLD_ICONS = { left: "M5 4v16M19 12H9m4-4-4 4 4 4", right: "M19 4v16M5 12h10m-4-4 4 4-4 4" };

function FoldIcon({ to }: { to: "left" | "right" }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-4 fill-none stroke-current stroke-[1.75]"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={FOLD_ICONS[to]} />
    </svg>
  );
}

export const PANEL =
  "flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl border border-foreground/15 bg-card";
export const PANEL_HEAD = "flex h-12 shrink-0 items-center gap-3 pr-2.5 pl-4";

/** A side panel that folds into a narrow strip; its content stays mounted. */
export function FoldingPanel({
  title,
  side,
  open,
  setOpen,
  info,
  actions,
  children,
}: {
  title: string;
  side: "left" | "right";
  open: boolean;
  setOpen: (open: boolean) => void;
  info?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={cn(PANEL, "@container w-full")} aria-label={title}>
      {open ? null : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label={`Show ${title.toLowerCase()}`}
          title={`Show ${title.toLowerCase()}`}
          className="flex h-full cursor-pointer flex-col items-center gap-3 pt-4 text-sm font-semibold hover:bg-foreground/5 focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-ring"
        >
          <FoldIcon to={side === "left" ? "right" : "left"} />
          <span className="[writing-mode:vertical-rl]">{title}</span>
        </button>
      )}
      <div className={cn("flex min-h-0 flex-1 flex-col", !open && "hidden")}>
        <div className={PANEL_HEAD}>
          <h2 className="text-sm font-semibold">{title}</h2>
          {info}
          <div className="ml-auto flex items-center gap-2">
            {actions}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label={`Fold ${title.toLowerCase()}`}
              title={`Fold ${title.toLowerCase()}`}
              className="inline-flex size-8 cursor-pointer items-center justify-center rounded-full border border-foreground/25 hover:bg-foreground/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            >
              <FoldIcon to={side} />
            </button>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}

/** No panel can be dragged narrower than this: the buttons in the terminal's head need it. */
const MIN_PANEL_PX = 400;

/** The gap between two panels. Dragging it reports which part of their common width the
 * left one gets. Mouse only: the buttons that fold a panel are the accessible control. */
export function ColumnDivider({
  enabled,
  onResize,
}: {
  enabled: boolean;
  onResize: (fraction: number) => void;
}) {
  function drag(event: PointerEvent<HTMLDivElement>) {
    const divider = event.currentTarget;
    const left = divider.previousElementSibling?.getBoundingClientRect();
    const right = divider.nextElementSibling?.getBoundingClientRect();
    if (!divider.hasPointerCapture(event.pointerId) || !left || !right) return;
    const both = left.width + right.width;
    const min = Math.min(MIN_PANEL_PX, both / 2);
    const width = event.clientX - divider.offsetWidth / 2 - left.left;
    onResize(Math.min(both - min, Math.max(min, width)) / both);
  }

  return (
    <div
      data-divider=""
      title={enabled ? "Drag to change the width" : undefined}
      className={cn(
        "grid touch-none place-items-center select-none",
        enabled && "group cursor-col-resize",
      )}
      onPointerDown={(event) => {
        if (enabled && event.button === 0) event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={drag}
    >
      {enabled ? (
        <span className="h-10 w-1 rounded-full bg-foreground/25 group-hover:bg-foreground/55 group-active:bg-foreground/70" />
      ) : null}
    </div>
  );
}

export function Meter({ value, label }: { value: number; label: string }) {
  return (
    <span className="flex items-center gap-2 text-xs whitespace-nowrap text-foreground/70 tabular-nums">
      {label}
      <span className="h-1.5 w-14 overflow-hidden rounded-full bg-foreground/15">
        <span
          className={cn(
            "block h-full rounded-full",
            value > 0.9 ? "bg-destructive" : "bg-foreground",
          )}
          style={{ width: `${Math.round(Math.min(1, value) * 100)}%` }}
        />
      </span>
    </span>
  );
}
