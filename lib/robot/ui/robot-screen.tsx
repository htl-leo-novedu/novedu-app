"use client";

import "./robot.css";
import { useEffect, useId, useRef, useState } from "react";
import { MarkdownRenderer } from "@/app/markdown-renderer";
import { PAGE_CANVAS } from "@/components/page-main";
import { ProblemButton } from "@/components/problem-button";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DIALOG_BODY, DialogShell } from "@/components/ui/dialog-shell";
import { SEGMENTED_NAV, segmentedItemVariants } from "@/components/ui/segmented-nav";
import { cn } from "@/lib/utils";
import { clock } from "@/robot-package/src/core/world-clock";
import type { RobotPublic } from "../activity/schema";
import { robotStep } from "../server/actions";
import { RobotSession, SPEEDS } from "../session/session";
import { AgentPanel } from "./agent-panel";
import { MapPanel } from "./map-panel";
import { ColumnDivider, useSession, useSessionFrame } from "./panel";
import { TerminalPanel } from "./terminal-panel";

// The robot page: terminal, agent and map next to each other (docs/robot.md). Made
// for Full HD landscape; a small screen gets a note instead.

export default function RobotScreen({
  activity,
  code,
  userId,
}: {
  activity: RobotPublic;
  code: string;
  userId: string;
}) {
  const [session, setSession] = useState<RobotSession | null>(null);
  const [error, setError] = useState(false);
  const opening = useRef<Promise<RobotSession> | null>(null);

  useEffect(() => {
    let current = true;
    let stop: (() => void) | undefined;
    opening.current ??= RobotSession.open({
      activity,
      code,
      storageKey: `novedu-robot:${userId}:${code}`,
      step: robotStep,
    });
    opening.current.then(
      (opened) => {
        if (!current) return;
        stop = opened.run();
        setSession(opened);
      },
      (reason) => {
        console.error("robot: the session could not start", reason);
        if (current) setError(true);
      },
    );
    return () => {
      current = false;
      stop?.();
    };
  }, [activity, code, userId]);

  if (error) {
    return (
      <p className="m-auto">The robot could not be started in this browser. Reload the page.</p>
    );
  }
  if (!session) return <p className="m-auto text-foreground/70">Starting the robot…</p>;
  return <Screen session={session} code={code} />;
}

/** Widths of the panels relative to each other. Their sum stays far above 1, or folded
 * neighbours would leave free space. On a mission the map matters most. */
const SHARES = {
  base: { terminal: 122, agent: 98, map: 82 },
  mission: { terminal: 80, agent: 95, map: 125 },
};
type Panel = keyof typeof SHARES.base;

function Screen({ session, code }: { session: RobotSession; code: string }) {
  useSession(session);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [mapOpen, setMapOpen] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [reading, setReading] = useState(false);
  const { mission } = session;
  const { title, description } = session.activity;

  // Dragging a divider changes only the layout in use, base or mission.
  const [shares, setShares] = useState(SHARES);
  const phase = mission ? "mission" : "base";
  const { terminal, agent, map } = shares[phase];
  const columns = [
    terminalOpen ? `minmax(0,${terminal}fr)` : "3rem",
    "1rem",
    `minmax(0,${agent}fr)`,
    "1rem",
    mapOpen ? `minmax(0,${map}fr)` : "3rem",
  ].join(" ");

  function resize(left: Panel, right: Panel, fraction: number) {
    setShares((all) => {
      const both = all[phase][left] + all[phase][right];
      return {
        ...all,
        [phase]: { ...all[phase], [left]: both * fraction, [right]: both * (1 - fraction) },
      };
    });
  }

  return (
    <div className={cn(PAGE_CANVAS, "flex flex-col gap-3 px-5 pt-3 pb-4")}>
      <p className="m-auto max-w-md text-center lg:hidden">
        The robot needs a larger screen. Open this page on a computer and make the window wide.
      </p>
      <header className="flex shrink-0 items-center gap-6 max-lg:hidden">
        <h1 className="text-xl font-bold tracking-tight">{title}</h1>
        {description ? (
          <Button variant="outline" onClick={() => setReading(true)}>
            Task and tips
          </Button>
        ) : null}
        <div className="ml-auto flex items-center gap-4">
          <ProblemButton code={code} />
          <SpeedControl session={session} />
          <MissionClock session={session} />
          {mission ? (
            <Button variant="destructiveOutline" onClick={() => setCancelling(true)}>
              Cancel mission
            </Button>
          ) : null}
        </div>
      </header>
      <div
        className="grid min-h-0 flex-1 transition-[grid-template-columns] duration-500 has-[[data-divider]:active]:transition-none motion-reduce:transition-none max-lg:hidden"
        style={{ gridTemplateColumns: columns }}
      >
        <TerminalPanel session={session} open={terminalOpen} setOpen={setTerminalOpen} />
        <ColumnDivider
          enabled={terminalOpen}
          onResize={(fraction) => resize("terminal", "agent", fraction)}
        />
        <AgentPanel session={session} />
        <ColumnDivider
          enabled={mapOpen}
          onResize={(fraction) => resize("agent", "map", fraction)}
        />
        <MapPanel session={session} open={mapOpen} setOpen={setMapOpen} />
      </div>
      {description ? (
        <DialogShell open={reading} onClose={() => setReading(false)} title={title} size="fit">
          <div className={DIALOG_BODY}>
            <MarkdownRenderer content={description} />
          </div>
        </DialogShell>
      ) : null}
      <ConfirmDialog
        open={cancelling && mission !== null}
        onClose={() => setCancelling(false)}
        title="End this mission?"
        confirmLabel="End mission"
        pendingLabel="Ending"
        destructive
        onConfirm={async () => {
          session.cancelMission();
          return { ok: true };
        }}
      >
        The robot goes back to the base and the mission counts as failed. All files stay.
      </ConfirmDialog>
    </div>
  );
}

function SpeedControl({ session }: { session: RobotSession }) {
  useSession(session);
  const name = useId();
  return (
    <fieldset
      className={cn(SEGMENTED_NAV, "flex-nowrap")}
      title="Speed of missions and test drives. While the agent thinks, the clock runs normally."
    >
      <legend className="sr-only">Speed of time</legend>
      {SPEEDS.map((speed) => (
        <label
          key={speed}
          className={cn(
            segmentedItemVariants({ active: session.speed === speed }),
            "cursor-pointer tabular-nums has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
          )}
        >
          <input
            type="radio"
            name={name}
            value={speed}
            checked={session.speed === speed}
            onChange={() => session.setSpeed(speed)}
            className="sr-only"
          />
          {speed}×
        </label>
      ))}
    </fieldset>
  );
}

function MissionClock({ session }: { session: RobotSession }) {
  useSessionFrame(session);
  const { mission } = session;
  return (
    <p className="text-right tabular-nums">
      <strong
        className={cn(
          "block text-3xl leading-none tracking-tight",
          mission && session.secondsLeft < 60 && "text-destructive",
        )}
      >
        {clock(session.secondsLeft)}
      </strong>
      <span className="text-xs text-foreground/70">
        {mission ? `left on mission ${mission.number}` : "for each mission"}
      </span>
    </p>
  );
}
