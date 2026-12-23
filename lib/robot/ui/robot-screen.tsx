"use client";

import "./robot.css";
import { useEffect, useRef, useState } from "react";
import { PAGE_CANVAS } from "@/components/page-main";
import { ProblemButton } from "@/components/problem-button";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import type { RobotPublic } from "../activity/schema";
import { robotStep } from "../server/actions";
import { AgentPanel } from "./agent-panel";
import { MapPanel } from "./map-panel";
import { useSession, useSessionFrame } from "./panel";
import { clock, RobotSession } from "./session";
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

function Screen({ session, code }: { session: RobotSession; code: string }) {
  useSession(session);
  const [terminalOpen, setTerminalOpen] = useState(true);
  const [mapOpen, setMapOpen] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const { mission } = session;

  // Sums stay far above 1fr, or folded neighbours would leave free space.
  const [terminal, agent, map] = mission ? [80, 95, 125] : [122, 98, 82];
  const columns = [
    terminalOpen ? `minmax(0,${terminal}fr)` : "3rem",
    `minmax(0,${agent}fr)`,
    mapOpen ? `minmax(0,${map}fr)` : "3rem",
  ].join(" ");

  return (
    <div className={cn(PAGE_CANVAS, "flex flex-col gap-3 px-5 pt-3 pb-4")}>
      <p className="m-auto max-w-md text-center lg:hidden">
        The robot needs a larger screen. Open this page on a computer and make the window wide.
      </p>
      <header className="flex shrink-0 items-center gap-6 max-lg:hidden">
        <h1 className="text-xl font-bold tracking-tight">{session.activity.title}</h1>
        <div className="ml-auto flex items-center gap-4">
          <ProblemButton code={code} />
          <MissionClock session={session} />
          {mission ? (
            <Button variant="destructiveOutline" onClick={() => setCancelling(true)}>
              Cancel mission
            </Button>
          ) : null}
        </div>
      </header>
      <div
        className="grid min-h-0 flex-1 gap-4 transition-[grid-template-columns] duration-500 motion-reduce:transition-none max-lg:hidden"
        style={{ gridTemplateColumns: columns }}
      >
        <TerminalPanel session={session} open={terminalOpen} setOpen={setTerminalOpen} />
        <AgentPanel session={session} />
        <MapPanel session={session} open={mapOpen} setOpen={setMapOpen} />
      </div>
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
