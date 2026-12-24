import { expect, it } from "vitest";
import { testActivity } from "../test-fixtures";
import { Camera } from "./camera";

// The camera draws with WebGL, so it needs a real browser. How good a picture looks is for
// people to judge; this checks that it shows the site from the right side.

/** The size of a picture, and how much redder than blue its middle is, -255 to 255. */
async function look(url: string) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(width / 2 - 60, height / 2 - 40, 120, 80);
  let sum = 0;
  for (let at = 0; at < data.length; at += 4) sum += (data[at] ?? 0) - (data[at + 2] ?? 0);
  return { width, height, red: sum / (data.length / 4) };
}

it("draws the obstacles where the world has them", async () => {
  const { world } = testActivity({
    world: {
      area: { from: [-15, -15], to: [15, 15] },
      // The first container is red, the second one blue.
      boxes: [
        { from: [4, -3], to: [6, 3] },
        { from: [-6, -3], to: [-4, 3] },
      ],
      tags: { A: [0, 10] },
    },
  });
  const camera = new Camera(world);
  const east = camera.shoot([0, 0], 90);
  expect(east).toMatch(/^data:image\/jpeg;base64,/);
  expect(camera.shoot([0, 0], 90)).toBe(east);

  const [red, blue] = [await look(east), await look(camera.shoot([0, 0], 270))];
  expect(red).toMatchObject({ width: 768, height: 480 });
  expect(red.red).toBeGreaterThan(40);
  expect(blue.red).toBeLessThan(-10);
}, 60_000);
