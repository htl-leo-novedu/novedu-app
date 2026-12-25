// Where the obstacles stand on the map: circles, and rectangles that may stand at an angle.
// Bundled by the CLI: no React, no database.

import type { Body, Point } from "@/robot-package/src/world";

/** Metres; obstacles may touch the base and the walls, whatever the rounding makes of it. */
export const TOLERANCE = 1e-6;

const turned = ({ rotation = 0 }: Body) => {
  const angle = (rotation * Math.PI) / 180;
  return { cos: Math.cos(angle), sin: Math.sin(angle) };
};

/** A point of the map as seen from the middle of the body, along its own sides. */
function local(body: Body, [x, y]: Point): Point {
  const { cos, sin } = turned(body);
  const [dx, dy] = [x - body.at[0], y - body.at[1]];
  return [dx * cos - dy * sin, dx * sin + dy * cos];
}

/** How far the body goes from its middle along x and y. */
export function reach(body: Body): Point {
  const { size, radius = 0 } = body;
  if (!size) return [radius, radius];
  const cos = Math.abs(turned(body).cos);
  const sin = Math.abs(turned(body).sin);
  return [(size[0] * cos + size[1] * sin) / 2, (size[0] * sin + size[1] * cos) / 2];
}

/** Whether the point is inside the body. */
export function blocks(body: Body, point: Point): boolean {
  const [x, y] = local(body, point);
  const { size, radius = 0 } = body;
  if (!size) return Math.hypot(x, y) <= radius;
  return Math.abs(x) <= size[0] / 2 && Math.abs(y) <= size[1] / 2;
}

/** Whether the body overlaps the square around 0,0 that goes `side` metres to every side. */
export function touchesSquare(body: Body, side: number): boolean {
  const half = side - TOLERANCE;
  const { at, size, radius = 0 } = body;
  const [ax, ay] = [Math.abs(at[0]), Math.abs(at[1])];
  if (!size) return Math.hypot(Math.max(0, ax - half), Math.max(0, ay - half)) < radius;
  // Two rectangles are apart when they are apart along a side of one of them.
  const [dx, dy] = reach(body);
  if (ax >= half + dx || ay >= half + dy) return false;
  const { cos, sin } = turned(body);
  const across = half * (Math.abs(cos) + Math.abs(sin));
  const [x, y] = local(body, [0, 0]);
  return Math.abs(x) < size[0] / 2 + across && Math.abs(y) < size[1] / 2 + across;
}
