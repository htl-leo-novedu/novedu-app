/** Metres on the map: x points right, y points up, the base is 0,0. */
export type Point = [number, number];

/** A rectangle on the map, from its lower left to its upper right corner. */
export interface Box {
  from: Point;
  to: Point;
}

export interface World {
  /** The site. Walls surround it. */
  area: Box;
  /** Obstacles. */
  boxes: Box[];
  /** NFC tags by name. */
  tags: Record<string, Point>;
}
