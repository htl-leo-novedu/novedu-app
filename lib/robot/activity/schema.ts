// Zod schema for the robot YAML document (docs/robot.md). One schema serves both
// the authoring check and the runtime read. Bundled by the CLI: no React, no database.

import { z } from "zod";
import { providerSchema, reasoningLevelSchema, withDefaultProvider } from "@/lib/llm/provider";
import type { Box, Point, World } from "@/robot-package/src/world";
import { blocks, reach, touchesSquare } from "./bodies";

export type { Box, Point, World };

const PointSchema = z.tuple([z.number(), z.number()]);

const BoxSchema = z.strictObject({
  from: PointSchema.meta({ description: "Lower left corner [x, y] in metres." }),
  to: PointSchema.meta({ description: "Upper right corner [x, y] in metres." }),
});

const RadiusSchema = z.number().min(0.05).max(50);
const SideSchema = z.number().min(0.1).max(100);

const CylinderSchema = z.strictObject({
  at: PointSchema.meta({ description: "The centre [x, y] in metres." }),
  radius: RadiusSchema.meta({ description: "In metres." }),
});

const ModelSchema = z
  .strictObject({
    src: z.string().min(1).meta({
      description:
        "The GLB file: a URL or a path relative to this file (both must be public, e.g. on GitHub), or with `hosted: true` the name of a model uploaded under Images.",
    }),
    hosted: z.boolean().default(false).meta({
      description: "Whether `src` is the name of a model uploaded to Novedu under Images.",
    }),
    at: PointSchema.meta({ description: "The centre [x, y] in metres." }),
    size: z.tuple([SideSchema, SideSchema]).optional().meta({
      description:
        "A rectangular body: width and depth in metres, before `rotation`. The model is scaled to fit into it and keeps its proportions.",
    }),
    radius: RadiusSchema.optional().meta({
      description: "A round body instead of `size`, in metres. The model is scaled to fit.",
    }),
    rotation: z.number().min(-360).max(360).default(0).meta({
      description: "Degrees clockwise. With 0 the front of the model looks down on the map.",
    }),
  })
  .refine(({ size, radius }) => (size === undefined) !== (radius === undefined), {
    message: "Give the model either a `size` or a `radius`.",
  });

/** The robot starts and ends inside this square around 0,0 (metres from the centre). */
export const BASE_HALF_SIZE = 2;
/** The one file the challenge itself puts on the robot; nobody can change it. */
export const MISSION_FILE = "MISSION.md";

const TAG_REFERENCE = /^\$tags\.(.+)$/;

/** The tag name behind a `$tags.<name>` value, or null for a literal value. */
export function tagReference(value: string | number): string | null {
  return typeof value === "string" ? (TAG_REFERENCE.exec(value)?.[1] ?? null) : null;
}

/** The ways in which the agent can reach the robot; a teacher picks at least one. */
export const ROBOT_ACCESS = ["tools", "cli", "node"] as const;
export type RobotAccess = (typeof ROBOT_ACCESS)[number];

const FILE_PATH = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*$/;

const GoalSchema = z.strictObject({
  file: z
    .string()
    .regex(FILE_PATH, "Use a relative path such as codes.json.")
    .meta({ description: "The file the robot has to bring back, e.g. codes.json." }),
  array_contains: z
    .array(z.union([z.string(), z.number()]))
    .min(1)
    .meta({
      description:
        "The file must be a JSON array holding all of these values. $tags.<name> stands for the code of a tag on the current mission.",
    }),
});
export type Goal = z.infer<typeof GoalSchema>;

function inside([x, y]: Point, box: Box): boolean {
  return x >= box.from[0] && x <= box.to[0] && y >= box.from[1] && y <= box.to[1];
}

function overlaps(a: Box, b: Box): boolean {
  return a.from[0] < b.to[0] && b.from[0] < a.to[0] && a.from[1] < b.to[1] && b.from[1] < a.to[1];
}

const BASE: Box = {
  from: [-BASE_HALF_SIZE, -BASE_HALF_SIZE],
  to: [BASE_HALF_SIZE, BASE_HALF_SIZE],
};

const WorldSchema = z
  .strictObject({
    area: BoxSchema.meta({
      description: "The site. The robot cannot leave it; walls surround it.",
    }),
    boxes: z.array(BoxSchema).max(50).default([]).meta({
      description: "Obstacles. The map does not show them, students find them with the robot.",
    }),
    cylinders: z.array(CylinderSchema).max(50).default([]).meta({
      description: "Round obstacles, hidden on the map like boxes.",
    }),
    models: z.array(ModelSchema).max(20).default([]).meta({
      description:
        "Obstacles that look like a 3D model in the pictures of the robot, hidden on the map like boxes.",
    }),
    tags: z
      .record(z.string().regex(/^[A-Za-z0-9_-]{1,20}$/), PointSchema)
      .default({})
      .meta({
        description:
          "NFC tags by name with their position [x, y]. Each tag gets a new random code on every mission.",
      }),
  })
  .superRefine((world, ctx) => {
    const fail = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const { area } = world;
    const ordered = (box: Box) => box.from[0] < box.to[0] && box.from[1] < box.to[1];
    if (!ordered(area)) return fail(["area"], "`from` must be the lower left corner of `to`.");
    if (area.to[0] - area.from[0] > 200 || area.to[1] - area.from[1] > 200) {
      fail(["area"], "The site can be at most 200 metres wide and high.");
    }
    if (!inside(BASE.from, area) || !inside(BASE.to, area)) {
      fail(
        ["area"],
        `The base around 0,0 (${BASE_HALF_SIZE * 2} x ${BASE_HALF_SIZE * 2} metres) must fit into the site.`,
      );
    }
    world.boxes.forEach((box, i) => {
      if (!ordered(box)) fail(["boxes", i], "`from` must be the lower left corner of `to`.");
      else if (overlaps(box, BASE)) fail(["boxes", i], "A box must not stand on the base.");
      else if (!inside(box.from, area) || !inside(box.to, area)) {
        fail(["boxes", i], "A box must be inside the site.");
      }
    });
    const bodies = [
      ...world.cylinders.map((body, i) => ({ body, path: ["cylinders", i], noun: "cylinder" })),
      ...world.models.map((body, i) => ({ body, path: ["models", i], noun: "model" })),
    ];
    for (const { body, path, noun } of bodies) {
      const [[x, y], [dx, dy]] = [body.at, reach(body)];
      if (touchesSquare(body, BASE_HALF_SIZE)) fail(path, `A ${noun} must not stand on the base.`);
      else if (!inside([x - dx, y - dy], area) || !inside([x + dx, y + dy], area)) {
        fail(path, `A ${noun} must be inside the site.`);
      }
    }
    for (const [name, at] of Object.entries(world.tags)) {
      if (!inside(at, area)) fail(["tags", name], "The tag is outside of the site.");
      if (world.boxes.some((box) => inside(at, box))) {
        fail(["tags", name], "The tag is inside a box, the robot cannot reach it.");
      }
      const blocker = bodies.find(({ body }) => blocks(body, at));
      if (blocker) {
        fail(["tags", name], `The tag is inside a ${blocker.noun}, the robot cannot reach it.`);
      }
    }
  });

export const RobotYamlSchema = z
  .strictObject({
    id: z
      .string()
      .min(1)
      .meta({ description: "Short machine-readable activity id, e.g. collect-the-codes." }),
    title: z.string().min(1).max(120).meta({ description: "The title students see." }),
    mission: z
      .string()
      .min(1)
      .max(8000)
      .meta({
        description: `The goal in Markdown. Students and the agent find it on the robot as the read-only file ${MISSION_FILE}.`,
      }),
    llm: z
      .strictObject({
        model: z
          .string()
          .min(1)
          .meta({ description: "The model inside the robot. Never sent to the browser." }),
        provider: providerSchema,
        reasoning: reasoningLevelSchema,
      })
      .meta({ id: "llm", description: "The model and provider that drive the robot." })
      .transform(withDefaultProvider),
    robot_access: z
      .array(z.enum(ROBOT_ACCESS))
      .min(1)
      .refine((ways) => new Set(ways).size === ways.length, "Name each way only once.")
      .default(["cli"])
      .meta({
        description:
          "How the agent can control the robot and read its sensors. `tools`: the model calls tools such as drive directly. `cli`: the command `robot` in the shell. `node`: JavaScript with the library @novedu/robot. The agent always has a shell for its files.",
      }),
    turn_on_spot: z.boolean().default(false).meta({
      description:
        "Whether the robot can also turn on the spot, with the command `turn`. Without it the robot only steers like a car, which is much harder in tight places.",
    }),
    mission_minutes: z
      .number()
      .min(1)
      .max(60)
      .default(10)
      .meta({ description: "How long the robot may be away from the base on each mission." }),
    world: WorldSchema.meta({
      description: "The site in metres. x points right, y points up, the base is at 0,0.",
    }),
    files: z
      .record(
        z.string().regex(FILE_PATH, "Use a relative path such as scripts/goto.sh."),
        z.string().max(20_000),
      )
      .default({})
      .meta({ description: "The files students find on the robot at the start, path to content." }),
    goal: z.array(GoalSchema).min(1).max(20).meta({
      description: "What Novedu checks when the robot is back at the base. All checks must pass.",
    }),
  })
  .superRefine((doc, ctx) => {
    if (MISSION_FILE in doc.files) {
      ctx.addIssue({
        code: "custom",
        path: ["files", MISSION_FILE],
        message: "Write the goal into `mission`; it becomes this file.",
      });
    }
    doc.goal.forEach((goal, i) => {
      goal.array_contains.forEach((value, j) => {
        const tag = tagReference(value);
        if (tag !== null && !(tag in doc.world.tags)) {
          ctx.addIssue({
            code: "custom",
            path: ["goal", i, "array_contains", j],
            message: `There is no tag "${tag}" in world.tags.`,
          });
        }
      });
    });
  });
export type RobotYaml = z.infer<typeof RobotYamlSchema>;

/** What the browser gets: everything except the model. */
export interface RobotPublic {
  title: string;
  mission: string;
  access: RobotAccess[];
  turnOnSpot: boolean;
  missionMinutes: number;
  world: World;
  /** Where the browser loads each of `world.models`; null when there is no such model. */
  modelUrls: (string | null)[];
  files: Record<string, string>;
  goal: Goal[];
}

export function robotPublic(robot: RobotYaml, modelUrls: (string | null)[] = []): RobotPublic {
  return {
    title: robot.title,
    mission: robot.mission,
    access: robot.robot_access,
    turnOnSpot: robot.turn_on_spot,
    missionMinutes: robot.mission_minutes,
    world: robot.world,
    modelUrls,
    files: robot.files,
    goal: robot.goal,
  };
}
