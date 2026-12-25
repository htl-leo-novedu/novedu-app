/** Metres on the map: x points right, y points up, the base is 0,0. */
export type Point = [number, number];

/** A rectangle on the map, from its lower left to its upper right corner. */
export interface Box {
  from: Point;
  to: Point;
}

/** A round obstacle. */
export interface Cylinder {
  at: Point;
  radius: number;
}

/**
 * An obstacle that looks like a 3D model. The robot bumps into its body: a cylinder with
 * `radius`, or a rectangle of `size` around `at`.
 */
export interface Model {
  at: Point;
  /** Width and depth of the rectangle in metres. */
  size?: Point;
  radius?: number;
  /** Degrees clockwise, like a compass. */
  rotation?: number;
  /** The file with the model. Only the camera in Novedu uses it. */
  src?: string;
  hosted?: boolean;
}

/** What an obstacle is for the physics and for the checks of an activity. */
export type Body = Pick<Model, "at" | "size" | "radius" | "rotation">;

/** A box in the form of the other obstacles: its centre and its size. */
export const boxBody = ({ from, to }: Box): Body & { size: Point } => ({
  at: [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2],
  size: [to[0] - from[0], to[1] - from[1]],
});

export interface World {
  /** The site. Walls surround it. */
  area: Box;
  /** Rectangular obstacles. */
  boxes: Box[];
  cylinders: Cylinder[];
  models: Model[];
  /** NFC tags by name. */
  tags: Record<string, Point>;
}
