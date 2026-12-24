// The robot in its world: Rapier physics, a car with a steering servo, and its sensors.
// Knows nothing about AI, chat, React or time of day: whoever owns it calls `step()`
// once per STEP_SECONDS of simulated time.
//
// Map coordinates are metres with x right and y up; headings are compass degrees (0 is
// up, 90 is right). Rapier's ground plane is x/z with y as the height, so map y is -z,
// and the car's nose is its local +z.

import type RAPIER from "@dimforge/rapier3d-compat";
import type { Box, Model, Point, World } from "../world";

type Rapier = typeof RAPIER;

export const STEP_SECONDS = 1 / 60;
export const MAX_STEER_DEGREES = 30;
export const MAX_SPEED = 2;
export const DEFAULT_SPEED = 1;
/** How near the centre of the robot has to be to read a tag. */
export const TAG_RANGE = 1.5;
/** How far the distance sensor can look, measured from the centre of the robot. */
export const DISTANCE_RANGE = 5;
/** How wide a picture of the camera is, in degrees. */
export const CAMERA_DEGREES = 70;

export const ROBOT_LENGTH = 1.2;
export const ROBOT_WIDTH = 0.7;
/** How far the corners are from the centre: the room it needs to turn on the spot. */
export const CORNER_RADIUS = Math.hypot(ROBOT_LENGTH, ROBOT_WIDTH) / 2;
const WHEELBASE = 0.8;
const TRACK = 0.6;
const WHEEL_RADIUS = 0.15;
const WALL_HEIGHT = 1;

const ACCELERATION = 1.5;
/** Turning on the spot: radians per second, and the most force of one wheel. */
const TURN_SPEED = Math.PI / 2;
const TURN_FORCE = 60;
const STALL_SECONDS = 1;
/** A bump counts again only after this long without contact, so a scrape is one bump. */
const BUMP_REARM_SECONDS = 0.7;

export type DriveEnd = "done" | "bump" | "blocked" | "stopped";
export interface DriveResult {
  end: DriveEnd;
  /** Metres driven along the path, negative in reverse; for a turn degrees, negative to the left. */
  distance: number;
  /** The side of the robot that touched something, for `bump`. */
  side?: Side;
}
/** One look of the distance sensor on the map. `to` is where it ended: at a hit, or in free space. */
export interface Beam {
  from: Point;
  to: Point;
  hit: boolean;
  distance: number;
}
export type Side = "front" | "back" | "left" | "right";

interface Drive {
  /** A turn on the spot counts in radians, positive to the right, and a drive in metres. */
  turn: boolean;
  target: number;
  speed: number;
  steer: number;
  driven: number;
  /** The heading at the last step: adding up the turning speed would be off by degrees. */
  heading: number;
  stalled: number;
  resolve: (result: DriveResult) => void;
}

export class RobotPhysics {
  readonly world: World;
  private readonly rapier: Rapier;
  private readonly physics: RAPIER.World;
  private readonly body: RAPIER.RigidBody;
  private readonly hull: RAPIER.Collider;
  private readonly car: RAPIER.DynamicRayCastVehicleController;
  private readonly solids: RAPIER.Collider[] = [];
  private drive: Drive | null = null;
  private sinceContact = Number.POSITIVE_INFINITY;
  /** Called for every new contact with a wall or a box. */
  onBump: (side: Side) => void = () => {};

  constructor(rapier: Rapier, world: World) {
    this.rapier = rapier;
    this.world = world;
    this.physics = new rapier.World({ x: 0, y: -9.81, z: 0 });
    this.physics.timestep = STEP_SECONDS;
    const { from, to } = world.area;
    this.addSolid({ from: [from[0] - 5, from[1] - 5], to: [to[0] + 5, to[1] + 5] }, -1, 0, false);
    const wall = 1;
    this.addSolid({ from: [from[0] - wall, from[1] - wall], to: [to[0] + wall, from[1]] });
    this.addSolid({ from: [from[0] - wall, to[1]], to: [to[0] + wall, to[1] + wall] });
    this.addSolid({ from: [from[0] - wall, from[1]], to: [from[0], to[1]] });
    this.addSolid({ from: [to[0], from[1]], to: [to[0] + wall, to[1]] });
    for (const box of world.boxes) this.addSolid(box);
    for (const body of [...world.cylinders, ...world.models]) this.addBody(body);

    this.body = this.physics.createRigidBody(
      rapier.RigidBodyDesc.dynamic().setCanSleep(false).setAngularDamping(0.5),
    );
    this.hull = this.physics.createCollider(
      rapier.ColliderDesc.cuboid(ROBOT_WIDTH / 2, 0.08, ROBOT_LENGTH / 2)
        .setMass(20)
        .setFriction(0.2),
      this.body,
    );
    this.car = this.physics.createVehicleController(this.body);
    // Wheels 0 and 1 are the steered front wheels.
    for (const z of [WHEELBASE / 2, -WHEELBASE / 2]) {
      for (const x of [TRACK / 2, -TRACK / 2]) {
        const i = this.car.numWheels();
        this.car.addWheel(
          { x, y: 0, z },
          { x: 0, y: -1, z: 0 },
          { x: -1, y: 0, z: 0 },
          0.12,
          WHEEL_RADIUS,
        );
        this.car.setWheelSuspensionStiffness(i, 60);
        this.car.setWheelSuspensionCompression(i, 6);
        this.car.setWheelSuspensionRelaxation(i, 8);
        this.car.setWheelMaxSuspensionTravel(i, 0.08);
        this.car.setWheelFrictionSlip(i, 5);
      }
    }
    this.home();
  }

  private addSolid(box: Box, bottom = 0, top = WALL_HEIGHT, bumps = true) {
    const [x1, y1] = box.from;
    const [x2, y2] = box.to;
    const collider = this.physics.createCollider(
      this.rapier.ColliderDesc.cuboid((x2 - x1) / 2, (top - bottom) / 2, (y2 - y1) / 2)
        .setTranslation((x1 + x2) / 2, (top + bottom) / 2, -(y1 + y2) / 2)
        .setFriction(bumps ? 0.2 : 1),
    );
    if (bumps) this.solids.push(collider);
  }

  /** A cylinder or a rectangle that may stand at an angle, as high as the boxes. */
  private addBody({ at: [x, y], size, radius, rotation = 0 }: Model) {
    const half = WALL_HEIGHT / 2;
    const { ColliderDesc } = this.rapier;
    const shape = size
      ? ColliderDesc.cuboid(size[0] / 2, half, size[1] / 2)
      : ColliderDesc.cylinder(half, radius ?? 0);
    // Rapier turns counterclockwise around the vertical axis.
    const angle = (-rotation * Math.PI) / 360;
    this.solids.push(
      this.physics.createCollider(
        shape
          .setTranslation(x, half, -y)
          .setRotation({ x: 0, y: Math.sin(angle), z: 0, w: Math.cos(angle) })
          .setFriction(0.2),
      ),
    );
  }

  /** Puts the robot on 0,0, facing up on the map, and lets the wheels settle. */
  home() {
    this.endDrive("stopped");
    this.body.setTranslation({ x: 0, y: 0.27, z: 0 }, true);
    // Local +z turned to -z: half a turn around the vertical axis.
    this.body.setRotation({ x: 0, y: 1, z: 0, w: 0 }, true);
    this.body.setLinvel({ x: 0, y: 0, z: 0 }, true);
    this.body.setAngvel({ x: 0, y: 0, z: 0 }, true);
    this.sinceContact = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 60; i++) this.step();
  }

  get position(): Point {
    const { x, z } = this.body.translation();
    return [x, -z];
  }

  /** The nose's direction on the ground as a unit vector in Rapier's x and z. */
  private get nose(): { x: number; z: number } {
    const { x, y, z, w } = this.body.rotation();
    const nx = 2 * (x * z + w * y);
    const nz = 1 - 2 * (x * x + y * y);
    const length = Math.hypot(nx, nz) || 1;
    return { x: nx / length, z: nz / length };
  }

  /** Compass degrees, 0 to 360. */
  get heading(): number {
    const { x, z } = this.nose;
    return ((Math.atan2(x, -z) * 180) / Math.PI + 360) % 360;
  }

  /** Metres per second along the nose; negative in reverse. */
  get speed(): number {
    const { x, z } = this.body.linvel();
    return x * this.nose.x + z * this.nose.z;
  }

  /** Radians per second, positive to the right. */
  private get turning(): number {
    return -this.body.angvel().y;
  }

  get driving(): boolean {
    return this.drive !== null;
  }

  get steering(): number {
    return this.drive?.steer ?? 0;
  }

  /**
   * One look of the distance sensor. It sits on top of the robot at its `position`;
   * `angle` is relative to the heading, positive to the right.
   */
  measure(angle = 0): Beam {
    const at = this.body.translation();
    const turn = ((this.heading + angle) * Math.PI) / 180;
    const direction = { x: Math.sin(turn), y: 0, z: -Math.cos(turn) };
    const hit = this.physics.castRay(
      new this.rapier.Ray({ x: at.x, y: WALL_HEIGHT / 2, z: at.z }, direction),
      DISTANCE_RANGE,
      true,
      undefined,
      undefined,
      this.hull,
      this.body,
    );
    const distance = hit?.timeOfImpact ?? DISTANCE_RANGE;
    return {
      from: [at.x, -at.z],
      to: [at.x + direction.x * distance, -(at.z + direction.z * distance)],
      hit: hit !== null,
      distance,
    };
  }

  /** The nearest tag in range, or null. */
  get tagInRange(): string | null {
    const [x, y] = this.position;
    const near = Object.entries(this.world.tags)
      .map(([name, at]) => ({ name, away: Math.hypot(at[0] - x, at[1] - y) }))
      .filter(({ away }) => away <= TAG_RANGE)
      .sort((a, b) => a.away - b.away);
    return near[0]?.name ?? null;
  }

  /** Drives `metres` along the path with fixed steering; positive steering is right. */
  driveBy(metres: number, steer: number, speed: number): Promise<DriveResult> {
    return this.start({ turn: false, target: metres, steer, speed });
  }

  /** Turns on the spot: the wheels of the two sides run against each other. Positive is right. */
  async turnBy(degrees: number): Promise<DriveResult> {
    const target = (degrees * Math.PI) / 180;
    const result = await this.start({ turn: true, target, steer: 0, speed: TURN_SPEED });
    return { ...result, distance: (result.distance * 180) / Math.PI };
  }

  private start(drive: Pick<Drive, "turn" | "target" | "steer" | "speed">): Promise<DriveResult> {
    this.endDrive("stopped");
    // A script that computes its way often gets 0. Nothing is left to do then.
    if (drive.target === 0) return Promise.resolve({ end: "done", distance: 0 });
    return new Promise((resolve) => {
      this.drive = { ...drive, driven: 0, heading: this.heading, stalled: 0, resolve };
    });
  }

  stop() {
    this.endDrive("stopped");
  }

  private endDrive(end: DriveEnd, side?: Side) {
    const { drive } = this;
    if (!drive) return;
    this.drive = null;
    drive.resolve({ end, distance: drive.driven, side });
  }

  /** Advances the world by STEP_SECONDS. */
  step() {
    const { drive } = this;
    const { speed } = this;
    const turn = drive?.turn ?? false;
    const rate = turn ? this.turning : speed;
    let wanted = 0;
    if (drive) {
      if (turn) {
        const { heading } = this;
        const degrees = ((heading - drive.heading + 540) % 360) - 180;
        drive.driven += (degrees * Math.PI) / 180;
        drive.heading = heading;
      } else drive.driven += speed * STEP_SECONDS;
      const direction = Math.sign(drive.target);
      const remaining = Math.abs(drive.target) - drive.driven * direction;
      if (remaining <= (turn ? 0.005 : 0.01)) {
        this.endDrive("done");
      } else {
        // Slow down in time to stop on the spot.
        wanted =
          direction *
          Math.min(drive.speed, Math.max(0.08, Math.sqrt((turn ? 4 : 1.6) * remaining)));
        drive.stalled = Math.abs(rate) < 0.03 ? drive.stalled + STEP_SECONDS : 0;
        if (drive.stalled > STALL_SECONDS) this.endDrive("blocked");
      }
    }
    const idle = this.drive === null;
    const limit = (20 * ACCELERATION * (idle ? 3 : 1)) / 4;
    const force = Math.max(-limit, Math.min(limit, (wanted - speed) * 60));
    const spin = Math.max(-TURN_FORCE, Math.min(TURN_FORCE, (wanted - rate) * 54));
    // With this axle direction, a positive wheel angle turns the nose to the left.
    const angle = (-(this.drive?.steer ?? 0) * Math.PI) / 180;
    for (let i = 0; i < 4; i++) {
      // The even wheels are on the left.
      this.car.setWheelEngineForce(i, this.drive?.turn ? (i % 2 === 0 ? spin : -spin) : force);
      this.car.setWheelBrake(i, idle && Math.abs(speed) < 0.05 ? 5 : 0);
      if (i < 2) this.car.setWheelSteering(i, angle);
    }
    this.car.updateVehicle(
      STEP_SECONDS,
      undefined,
      undefined,
      (c) => c.handle !== this.hull.handle,
    );
    this.physics.step();
    this.senseBump();
  }

  private senseBump() {
    const side = this.contactSide();
    if (side === null) {
      this.sinceContact += STEP_SECONDS;
      return;
    }
    const fresh = this.sinceContact > BUMP_REARM_SECONDS;
    this.sinceContact = 0;
    if (!fresh) return;
    this.endDrive("bump", side);
    this.onBump(side);
  }

  private contactSide(): Side | null {
    let touching: RAPIER.Collider | null = null;
    for (const solid of this.solids) {
      this.physics.contactPair(this.hull, solid, (manifold) => {
        for (let i = 0; i < manifold.numContacts(); i++) {
          if (manifold.contactDist(i) < 0.005) touching = solid;
        }
      });
      if (touching) break;
    }
    if (!touching) return null;
    const at = this.body.translation();
    const point = (touching as RAPIER.Collider).projectPoint(at, true)?.point ?? at;
    const { x, z } = this.nose;
    const [dx, dz] = [point.x - at.x, point.z - at.z];
    const ahead = (dx * x + dz * z) / ROBOT_LENGTH;
    const right = (dz * x - dx * z) / ROBOT_WIDTH;
    if (Math.abs(ahead) >= Math.abs(right)) return ahead > 0 ? "front" : "back";
    return right > 0 ? "right" : "left";
  }

  dispose() {
    this.endDrive("stopped");
    this.physics.free();
  }
}
