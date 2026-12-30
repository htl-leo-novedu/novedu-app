"use client";

import { type MouseEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  CAMERA_DEGREES,
  DISTANCE_RANGE,
  LIGHT_DEGREES,
  ROBOT_LENGTH,
  ROBOT_WIDTH,
  TAG_RANGE,
} from "@/robot-package/src/core/robot";
import { BASE_HALF_SIZE, type Point, type World } from "../activity/schema";
import type { RobotSession } from "../session/session";
import { FoldingPanel, useSession, useSessionFrame } from "./panel";

// The site from above. One SVG unit is one metre; SVG's y grows downwards, so map
// coordinates are drawn with a negated y.

export function MapPanel({
  session,
  open,
  setOpen,
}: {
  session: RobotSession;
  open: boolean;
  setOpen: (open: boolean) => void;
}) {
  useSession(session);
  const [pointer, setPointer] = useState<Point | null>(null);
  const { mission, path, testDrive, missions } = session;
  const info = mission
    ? null
    : testDrive
      ? "test drive"
      : path.length > 1
        ? `path of mission ${missions}`
        : null;

  function track(event: MouseEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return;
    const at = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    setPointer([at.x, -at.y]);
  }

  return (
    <FoldingPanel
      title="Map"
      side="right"
      open={open}
      setOpen={setOpen}
      info={info ? <span className="text-xs text-foreground/70">{info}</span> : null}
      actions={
        <>
          {pointer ? (
            <span className="mr-1 text-xs text-foreground/70 tabular-nums">
              Pointer at {pointer.map((value) => value.toFixed(1)).join(", ")}
            </span>
          ) : null}
          {session.readings.length > 0 ? (
            <Button variant="link" className="mr-1 text-xs" onClick={() => session.clearReadings()}>
              Clear readings
            </Button>
          ) : null}
        </>
      }
    >
      <Site session={session} onMove={track} onLeave={() => setPointer(null)} />
      <Readings session={session} />
    </FoldingPanel>
  );
}

function ticks(from: number, to: number, step: number): number[] {
  const first = Math.ceil(from / step) * step;
  return Array.from({ length: Math.floor((to - first) / step) + 1 }, (_, i) => first + i * step);
}

function Site({
  session,
  onMove,
  onLeave,
}: {
  session: RobotSession;
  onMove: (event: MouseEvent<SVGSVGElement>) => void;
  onLeave: () => void;
}) {
  useSessionFrame(session);
  const { world, hiddenTags } = session.activity;
  const tags = Object.entries(world.tags).filter(([name]) => !hiddenTags.includes(name));
  const { robot, path, readTags, readings, beam, look, mission, testDrive } = session;
  const [x1, y1] = world.area.from;
  const [x2, y2] = world.area.to;
  // Text and lines keep their look on a site of any size.
  const unit = Math.max(x2 - x1, y2 - y1) / 40;
  const [x, y] = robot.position;
  const end = path.at(-1);
  const stoppedAway =
    !mission && !testDrive && end && Math.max(Math.abs(end[0]), Math.abs(end[1])) > BASE_HALF_SIZE;

  return (
    <svg
      viewBox={`${x1 - 3.5 * unit} ${-y2 - 1.5 * unit} ${x2 - x1 + 5 * unit} ${y2 - y1 + 4.5 * unit}`}
      role="img"
      aria-label="Map of the site with the base, the tags, the path of the robot and its distance readings"
      className="min-h-0 w-full flex-1 border-y border-foreground/10 bg-canvas text-foreground select-none"
      onMouseMove={onMove}
      onMouseLeave={onLeave}
    >
      <Ground world={world} unit={unit} />
      {tags.map(([name, [tagX, tagY]]) => (
        <g key={name} transform={`translate(${tagX} ${-tagY})`}>
          <circle
            r={TAG_RANGE}
            className="fill-brand-deep/10 stroke-brand-deep"
            strokeWidth={0.08 * unit}
            strokeDasharray={`${0.4 * unit} ${0.3 * unit}`}
          />
          <circle
            r={0.75 * unit}
            className={
              readTags.has(name) ? "fill-success stroke-success" : "fill-card stroke-current"
            }
            strokeWidth={0.15 * unit}
          />
          <text
            y={0.38 * unit}
            fontSize={1.05 * unit}
            textAnchor="middle"
            className={
              readTags.has(name) ? "fill-background font-semibold" : "fill-current font-semibold"
            }
          >
            {name}
          </text>
          <text
            y={TAG_RANGE + 1.1 * unit}
            fontSize={unit}
            textAnchor="middle"
            className="fill-current font-medium tabular-nums"
          >
            {tagX}, {tagY}
          </text>
        </g>
      ))}
      <polyline
        points={path.map(([px, py]) => `${px},${-py}`).join(" ")}
        fill="none"
        strokeWidth={0.3 * unit}
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeDasharray={mission ? undefined : `${0.8 * unit} ${0.7 * unit}`}
        className={mission ? "stroke-chart-1" : "stroke-foreground/50"}
      />
      {robot.light !== null ? (
        <Cone
          from={[x, y]}
          direction={robot.heading + robot.light}
          degrees={LIGHT_DEGREES}
          length={9 * unit}
          className="fill-chart-3/40"
        />
      ) : null}
      {look ? (
        <Cone
          from={look.from}
          direction={look.direction}
          degrees={CAMERA_DEGREES}
          length={9 * unit}
          className="fill-brand-deep/25"
        />
      ) : null}
      {beam ? (
        <line
          x1={beam.from[0]}
          y1={-beam.from[1]}
          x2={beam.to[0]}
          y2={-beam.to[1]}
          strokeWidth={0.12 * unit}
          className="stroke-destructive/60"
        />
      ) : null}
      <g className="fill-destructive">
        {readings.map(([px, py]) => (
          <circle key={`${px},${py}`} cx={px} cy={-py} r={0.28 * unit} />
        ))}
      </g>
      {stoppedAway && end ? (
        <g transform={`translate(${end[0]} ${-end[1]})`} className="fill-destructive">
          <circle r={0.8 * unit} />
          <path
            d="M-.3-.3.3.3M.3-.3-.3.3"
            transform={`scale(${unit})`}
            strokeWidth={0.2}
            strokeLinecap="round"
            className="stroke-background"
          />
          <text
            y={end[1] < y1 + 3 * unit ? -1.3 * unit : 2 * unit}
            fontSize={unit}
            textAnchor={
              end[0] > x2 - 4 * unit ? "end" : end[0] < x1 + 4 * unit ? "start" : "middle"
            }
            className="font-semibold"
          >
            Stopped here
          </text>
        </g>
      ) : null}
      <Car x={x} y={y} heading={robot.heading} steering={robot.steering} scale={1.7 * unit} />
    </svg>
  );
}

function Ground({ world, unit }: { world: World; unit: number }) {
  const [x1, y1] = world.area.from;
  const [x2, y2] = world.area.to;
  const [across, up] = [ticks(x1, x2, 5), ticks(y1, y2, 5)];
  /** The last number of each axis names the unit; on every number it would not fit. */
  const label = (at: number, axis: number[]) => (at === axis.at(-1) ? `${at} m` : at);
  return (
    <>
      <rect x={x1} y={-y2} width={x2 - x1} height={y2 - y1} className="fill-card" />
      <g className="stroke-foreground/10" strokeWidth={0.06 * unit}>
        {across.map((at) => (
          <line key={`x${at}`} x1={at} x2={at} y1={-y1} y2={-y2} />
        ))}
        {up.map((at) => (
          <line key={`y${at}`} x1={x1} x2={x2} y1={-at} y2={-at} />
        ))}
      </g>
      <g fontSize={unit} className="fill-foreground/70 tabular-nums">
        {across.map((at) => (
          <text key={`x${at}`} x={at} y={-y1 + 1.6 * unit} textAnchor="middle">
            {label(at, across)}
          </text>
        ))}
        {up.map((at) => (
          <text key={`y${at}`} x={x1 - 0.6 * unit} y={-at + 0.35 * unit} textAnchor="end">
            {label(at, up)}
          </text>
        ))}
      </g>
      <rect
        x={-BASE_HALF_SIZE}
        y={-BASE_HALF_SIZE}
        width={2 * BASE_HALF_SIZE}
        height={2 * BASE_HALF_SIZE}
        rx={0.4}
        className="fill-brand-deep/15 stroke-brand-deep"
        strokeWidth={0.15 * unit}
      />
      <text
        y={BASE_HALF_SIZE + 1.1 * unit}
        fontSize={unit}
        textAnchor="middle"
        className="fill-brand-deep font-semibold"
      >
        Base
      </text>
      <rect
        x={x1}
        y={-y2}
        width={x2 - x1}
        height={y2 - y1}
        fill="none"
        className="stroke-foreground/50"
        strokeWidth={0.2 * unit}
      />
    </>
  );
}

/** What a picture shows, or where the light points; how far they reach is not drawn. */
function Cone({
  from,
  direction,
  degrees,
  length,
  className,
}: {
  from: Point;
  direction: number;
  degrees: number;
  length: number;
  className: string;
}) {
  const half = ((degrees / 2) * Math.PI) / 180;
  const [x, y] = [length * Math.sin(half), -length * Math.cos(half)];
  return (
    <path
      d={`M0 0 ${-x} ${y}A${length} ${length} 0 0 1 ${x} ${y}z`}
      transform={`translate(${from[0]} ${-from[1]}) rotate(${direction})`}
      className={className}
    />
  );
}

const WHEELS: Point[] = [
  [-0.3, -0.4],
  [0.3, -0.4],
  [-0.3, 0.4],
  [0.3, 0.4],
];

function Car({
  x,
  y,
  heading,
  steering,
  scale,
}: {
  x: number;
  y: number;
  heading: number;
  steering: number;
  /** Drawn larger than it is, or it would be hard to find on the map. */
  scale: number;
}) {
  return (
    <g transform={`translate(${x} ${-y}) rotate(${heading}) scale(${scale})`}>
      <g className="fill-current">
        {WHEELS.map(([wx, wy]) => (
          <rect
            key={`${wx},${wy}`}
            x={-0.09}
            y={-0.18}
            width={0.18}
            height={0.36}
            rx={0.05}
            transform={`translate(${wx} ${wy}) rotate(${wy < 0 ? steering : 0})`}
          />
        ))}
      </g>
      <rect
        x={-ROBOT_WIDTH / 2 + 0.08}
        y={-ROBOT_LENGTH / 2}
        width={ROBOT_WIDTH - 0.16}
        height={ROBOT_LENGTH}
        rx={0.15}
        className="fill-card stroke-current"
        strokeWidth={0.08}
      />
      <path d="M-.16-.2 0-.46.16-.2z" className="fill-brand-deep" />
    </g>
  );
}

function Readings({ session }: { session: RobotSession }) {
  useSessionFrame(session);
  const { robot } = session;
  const ahead = robot.measure();
  const readings = [
    ["Position", robot.position.map((v) => (Math.round(v * 10) / 10 + 0).toFixed(1)).join(", ")],
    ["Heading", `${Math.round(robot.heading) % 360}°`],
    ["Speed", `${Math.abs(robot.speed).toFixed(1)} m/s`],
    ["Distance", ahead.hit ? `${ahead.distance.toFixed(1)} m` : `over ${DISTANCE_RANGE} m`],
  ];
  return (
    <dl className="grid shrink-0 grid-cols-4 px-1.5 py-2.5 tabular-nums">
      {readings.map(([name, value]) => (
        <div key={name} className="min-w-0 px-2.5">
          <dt className="text-xs text-foreground/70">{name}</dt>
          <dd className="font-semibold whitespace-nowrap">{value}</dd>
        </div>
      ))}
    </dl>
  );
}
