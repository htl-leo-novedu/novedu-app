# @novedu/robot

Write scripts for the robot in [Novedu](https://novedu.at/) in TypeScript, test
them on your own computer, and run them on the robot.

The package contains a complete simulation of the robot: the same physics, drive
and sensors as in Novedu, without the map, the camera and the AI agent.

## Start

You need Node.js 22 or newer and a TypeScript project with `"type": "module"`.

```sh
npm install -D @novedu/robot typescript vitest @types/node
```

## Write a script

```ts
// src/approach.ts
import type { Robot } from "@novedu/robot";

/** Drives forward until something is close. Answers the metres driven. */
export async function approach(robot: Robot, keep = 1): Promise<number> {
  let driven = 0;
  for (;;) {
    const { distance, hit } = await robot.distance();
    if (hit && distance <= keep) return driven;
    const drive = await robot.drive(Math.min(1, distance - keep + 0.05));
    driven += drive.driven;
    if (drive.result !== "done") return driven;
  }
}
```

```ts
// src/main.ts
import { connect } from "@novedu/robot";
import { approach } from "./approach.js";

const robot = await connect();
console.log(`${await approach(robot, Number(process.argv[2] ?? 1))} m driven`);
```

Your editor shows every function of the robot with its description.

## Test it

```ts
// src/approach.test.ts
import { simulate } from "@novedu/robot/simulator";
import { expect, it } from "vitest";
import { approach } from "./approach.js";

it("stops in front of a wall", async () => {
  const robot = await simulate({
    boxes: [{ from: [-2, 8], to: [2, 9] }],
    tags: { A: [3, 5] },
  });
  await approach(robot);
  expect((await robot.distance()).distance).toBeLessThan(1.1);
  expect(robot.bumps).toBe(0);
});
```

Round obstacles go into `cylinders`: `[{ at: [4, 6], radius: 1 }]`.

If the robot of your activity can turn on the spot, start the simulation with
`turnOnSpot: true`. Then `robot.turn(90)` works in the test, too. For an activity at
night use `night: true`, which gives the robot its light: `robot.light(45)` points it,
`robot.light("off")` switches it off.

A simulated robot also knows `seconds`, `bumps` and `path`. A tag answers with
`TEST-` and its name. Simulated time passes as fast as your computer allows.

## Run it on the robot

```sh
npx robot-build src/main.ts dist/approach.js
```

This makes one JavaScript file from your modules. Upload it in the terminal panel
in Novedu. Then you or the robot's agent can run it:

```sh
node approach.js 2
```

The simulator stays on your computer, and the robot brings its own copy of this
library. If your version is newer than the robot's, the robot says which one to
install.

## What a script can use on the robot

- `@novedu/robot`, `console`, `process.argv`, `process.exit`, `setTimeout`
- `readFile`, `writeFile` and `appendFile` from `node:fs/promises`, for text files
- npm packages that need nothing else of Node.js; they become part of your file

There is no network. A script that calculates for half a second without waiting
for the robot is stopped, and so is one that the agent started two minutes ago.
