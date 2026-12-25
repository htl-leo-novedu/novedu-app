import { BoxGeometry, CanvasTexture, Mesh, MeshStandardMaterial } from "three";
import { GLTFExporter } from "three/addons/exporters/GLTFExporter.js";
import { expect, it, vi } from "vitest";
import { testActivity } from "../test-fixtures";
import { Camera } from "./camera";

// The camera draws with WebGL, so it needs a real browser. How good a picture looks is for
// people to judge; this checks that it shows the site from the right side.

/**
 * The size of a picture, how much redder than blue its middle is (-255 to 255), and the
 * brightest colour value there.
 */
async function look(url: string) {
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const { width, height } = bitmap;
  const context = new OffscreenCanvas(width, height).getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  context.drawImage(bitmap, 0, 0);
  const { data } = context.getImageData(width / 2 - 60, height / 2 - 40, 120, 80);
  let [sum, brightest] = [0, 0];
  for (let at = 0; at < data.length; at += 4) {
    sum += (data[at] ?? 0) - (data[at + 2] ?? 0);
    brightest = Math.max(brightest, data[at] ?? 0, data[at + 1] ?? 0, data[at + 2] ?? 0);
  }
  return { width, height, red: sum / (data.length / 4), brightest };
}

it("draws the obstacles where the world has them", async () => {
  const activity = testActivity({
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
  const camera = await Camera.open(activity);
  const east = camera.shoot([0, 0], 90, null);
  expect(east).toMatch(/^data:image\/jpeg;base64,/);
  expect(camera.shoot([0, 0], 90, null)).toBe(east);

  const [red, blue] = [await look(east), await look(camera.shoot([0, 0], 270, null))];
  expect(red).toMatchObject({ width: 768, height: 480 });
  expect(red.red).toBeGreaterThan(40);
  expect(blue.red).toBeLessThan(-10);
}, 60_000);

/** A GLB with a blue texture, 10 units wide and far off its own centre. */
async function blueModel() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 16;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("no 2D canvas");
  context.fillStyle = "#1040ff";
  context.fillRect(0, 0, 16, 16);
  const material = new MeshStandardMaterial({ map: new CanvasTexture(canvas) });
  const mesh = new Mesh(new BoxGeometry(10, 10, 10), material);
  mesh.position.set(300, 40, -80);
  const file = await new GLTFExporter().parseAsync(mesh, { binary: true });
  return URL.createObjectURL(new Blob([file as ArrayBuffer]));
}

it("shows a 3D model with its texture, and a plain obstacle when it cannot be loaded", async () => {
  const activity = testActivity({
    world: {
      area: { from: [-15, -15], to: [15, 15] },
      models: [
        { src: "blue.glb", at: [5, 0], size: [3, 3] },
        { src: "blue.glb", at: [0, 5], radius: 1.5 },
        { src: "gone.glb", at: [-5, 0], size: [3, 3] },
      ],
      tags: { A: [0, -10] },
    },
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const url = await blueModel();
  const camera = await Camera.open({ ...activity, modelUrls: [url, url, null] });
  expect(warn).toHaveBeenCalledOnce();
  warn.mockRestore();
  const red = async (heading: number) => (await look(camera.shoot([0, 0], heading, null))).red;
  expect(await red(90)).toBeLessThan(-40);
  expect(await red(0)).toBeLessThan(-40);
  // The plain obstacle is red, like the first container.
  expect(await red(270)).toBeGreaterThan(40);
}, 60_000);

it("shows the sides of an obstacle at night only in the light", async () => {
  const activity = testActivity({
    world: {
      area: { from: [-15, -15], to: [15, 15] },
      boxes: [
        { from: [6, -3], to: [8, 3] },
        { from: [-8, -3], to: [-6, 3] },
        { from: [-3, 6], to: [3, 8] },
        { from: [-3, -8], to: [3, -6] },
      ],
      tags: { A: [12, 12] },
    },
  });
  const camera = await Camera.open({ ...activity, night: true });
  // Every direction counts: the moon must not light one side.
  for (const heading of [0, 90, 180, 270]) {
    const seen = async (light: number | null) =>
      (await look(camera.shoot([0, 0], heading, light))).brightest;
    expect(await seen(heading)).toBeGreaterThan(120);
    expect(await seen(null)).toBeLessThan(25);
    expect(await seen(heading + 60)).toBeLessThan(25);
  }
}, 60_000);

it("shows a billboard with its text on the front only", async () => {
  const board = (text: string) =>
    testActivity({
      world: {
        area: { from: [-15, -15], to: [15, 15] },
        billboards: [
          { at: [0, 6], text },
          { at: [0, -6], text },
        ],
        tags: { A: [12, 12] },
      },
    });
  const pictures = async (text: string) => {
    const camera = await Camera.open(board(text));
    return [camera.shoot([0, 0], 0, null), camera.shoot([0, 0], 180, null)];
  };
  const [one, other] = [await pictures("GO TO 12, 12"), await pictures("STOP")];
  // The front of the first one looks to the robot, the second one shows its back.
  expect(one[0]).not.toBe(other[0]);
  expect(one[1]).toBe(other[1]);
  expect((await look(one[0] ?? "")).brightest).toBeGreaterThan(200);
}, 60_000);
