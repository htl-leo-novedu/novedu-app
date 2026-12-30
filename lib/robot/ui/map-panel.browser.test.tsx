import { useState } from "react";
import { beforeEach, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import "@/app/globals.css";
import type { RobotSession } from "../session/session";
import { bash, fakeStorage, openSession } from "../session/test-session";
import { MapPanel } from "./map-panel";

// The map: what it draws from the session, and above all what it keeps to itself.

const map = page.getByRole("img", { name: /^Map of the site/ });

function Panel({ session }: { session: RobotSession }) {
  const [open, setOpen] = useState(true);
  return (
    <div style={{ display: "flex", width: 600, height: 700 }}>
      <MapPanel session={session} open={open} setOpen={setOpen} />
    </div>
  );
}

async function open(options: Parameters<typeof openSession>[0] = {}) {
  const opened = await openSession(options);
  await render(<Panel session={opened.session} />);
  return opened;
}

beforeEach(() => {
  fakeStorage();
});

it("shows the base and the tags with their places, but no obstacle", async () => {
  const { session } = await open();
  for (const text of ["Base", "A", "0, 4", "B", "10, 0"]) {
    await expect.element(map.getByText(text, { exact: true })).toBeInTheDocument();
  }
  // The last number of each axis names the unit.
  expect(map.getByText("15 m", { exact: true }).elements()).toHaveLength(2);
  // The ground, the base, the border, and the car with its wheels. The box is not there.
  expect(session.activity.world.boxes).toHaveLength(1);
  expect(map.element().querySelectorAll("rect")).toHaveLength(3 + 5);
});

it("leaves out hidden tags, also after the robot read them", async () => {
  const world = {
    area: { from: [-5, -5], to: [15, 15] },
    tags: { A: [10, 0], B: { at: [0, 4], hidden: true } },
  };
  const { session } = await open({ activity: { world } });
  await session.runInTerminal("robot drive 3 && robot nfc read");
  expect(session.readTags).toEqual(new Set(["B"]));
  await expect.element(page.getByText(/^(-?0\.0), 3\.0$/)).toBeVisible();
  await expect.element(map.getByText("A", { exact: true })).toBeInTheDocument();
  expect(map.getByText("B", { exact: true }).query()).toBeNull();
  expect(map.getByText("0, 4", { exact: true }).query()).toBeNull();
});

it("keeps a dot where a measurement hit something until the student clears them", async () => {
  const { session } = await open();
  await session.runInTerminal("robot drive 5 && robot distance");
  const dot = () => map.element().querySelector("g.fill-destructive circle");
  await expect.poll(dot).not.toBeNull();
  // The box ahead starts at y = 9; upwards is negative in the drawing.
  expect(Number(dot()?.getAttribute("cy"))).toBeCloseTo(-9, 1);
  await page.getByRole("button", { name: "Clear readings" }).click();
  await expect.poll(dot).toBeNull();
});

it("shows where the light points until it is off", async () => {
  const { session } = await open({ activity: { night: true } });
  const cone = () => map.element().querySelector('path[class*="fill-chart-3"]');
  expect(cone()).toBeNull();
  await session.runInTerminal("robot light 90; robot drive 0.5");
  await expect.poll(() => cone()?.getAttribute("transform")).toMatch(/rotate\((89\.|90|449\.|450)/);
  await session.runInTerminal("robot light off; robot drive 0");
  await expect.poll(cone).toBeNull();
});

it("names a test drive and shows the readings of the moving robot", async () => {
  const { session } = await open();
  await session.runInTerminal("robot drive 1");
  await expect.element(page.getByText("test drive")).toBeVisible();
  await expect.element(page.getByText(/^(-?0\.0), 1\.0$/)).toBeVisible();
  await expect.element(page.getByText("0.0 m/s")).toBeVisible();
});

it("marks where a failed mission stopped", async () => {
  const { session } = await open({ replies: [bash("robot drive 5"), "I stay here."] });
  await session.startMission("Drive.");
  await expect.element(map.getByText("Stopped here")).toBeInTheDocument();
  await expect.element(page.getByText("path of mission 1")).toBeVisible();
});

it("tells the coordinates under the pointer", async () => {
  await open();
  await userEvent.hover(map.getByText("A", { exact: true }));
  await expect.element(page.getByText(/^Pointer at -?0\.\d, [34]\.\d$/)).toBeVisible();
});

it("folds into a strip and opens again", async () => {
  await open();
  await page.getByRole("button", { name: "Fold map" }).click();
  await expect.element(page.getByText("Position")).not.toBeVisible();
  await page.getByRole("button", { name: "Show map" }).click();
  await expect.element(page.getByText("Position")).toBeVisible();
});
