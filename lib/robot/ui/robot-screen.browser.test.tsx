import { beforeEach, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import "@/app/globals.css";

// The whole page with a model that never answers. The panels have tests of their own.

const robotStep = vi.hoisted(() => vi.fn());
vi.mock("../server/actions", () => ({ robotStep }));
vi.mock("@/components/problem-button", () => ({ ProblemButton: () => null }));

import { RobotSession } from "../session/session";
import { fakeStorage } from "../session/test-session";
import { testActivity } from "../test-fixtures";
import RobotScreen from "./robot-screen";

const activity = testActivity();
const button = (name: string) => page.getByRole("button", { name });

const open = (shown = activity) =>
  render(
    <div style={{ display: "flex", height: 760 }}>
      <RobotScreen activity={shown} code="a1b2c3d4e5" userId="u1" />
    </div>,
  );

beforeEach(() => {
  fakeStorage();
  robotStep.mockReturnValue(new Promise(() => {}));
});

it("starts a mission, runs the clock and cancels only after a question", async () => {
  await open();
  await expect.element(page.getByRole("heading", { name: "Test robot" })).toBeVisible();
  for (const name of ["Terminal", "Agent", "Map"]) {
    await expect.element(page.getByRole("region", { name })).toBeVisible();
  }
  await expect.element(page.getByText("5:00")).toBeVisible();
  await expect.element(button("Cancel mission")).not.toBeInTheDocument();
  await expect.element(button("Task and tips")).not.toBeInTheDocument();

  await page.getByRole("textbox", { name: /^Message to the agent/ }).fill("Go.");
  await button("Start mission").click();
  await expect.element(page.getByText("left on mission 1")).toBeVisible();
  await expect.element(page.getByText("4:58")).toBeVisible();
  expect(robotStep).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ code: "a1b2c3d4e5", agentsMd: "AGENTS-MARKER\n" }),
  );

  await button("Cancel mission").click();
  await expect.element(page.getByText("left on mission 1")).toBeVisible();
  await button("End mission").click();
  await expect
    .element(page.getByRole("heading", { name: /^Mission 1 failed/ }))
    .toBeInTheDocument();
  await expect.element(page.getByText("for each mission")).toBeVisible();
});

it("keeps the task and the tips at hand on a mission, when the activity has them", async () => {
  await open(testActivity({ description: "TASK-MARKER" }));
  await button("Start mission").click();
  await expect.element(page.getByText("left on mission 1")).toBeVisible();
  await button("Task and tips").click();
  await expect.element(page.getByRole("dialog").getByText("TASK-MARKER")).toBeVisible();
  await button("Close").click();
  await expect.element(page.getByText("TASK-MARKER")).not.toBeVisible();
});

it("changes the widths of two panels when the divider between them is dragged", async () => {
  await page.viewport(1920, 1050);
  const { container } = await open();
  const panel = (name: string) => page.getByRole("region", { name });
  const width = (name: string) => panel(name).element().getBoundingClientRect().width;
  await expect.element(panel("Map")).toBeVisible();
  const [left, right] = container.querySelectorAll("[data-divider]");
  if (!left || !right) throw new Error("a divider is missing");
  const before = { terminal: width("Terminal"), map: width("Map") };

  // A real mouse. The drop is 20 px into the agent, half a divider belongs to the gap.
  await userEvent.dragAndDrop(left, panel("Agent"), { targetPosition: { x: 20, y: 300 } });
  await expect.poll(() => width("Terminal")).toBeCloseTo(before.terminal + 28, -1);
  expect(width("Map")).toBeCloseTo(before.map, 0);

  // Far beyond the agent: it keeps its minimum, and the terminal its width.
  const terminal = width("Terminal");
  await userEvent.dragAndDrop(right, panel("Terminal"), { targetPosition: { x: 50, y: 300 } });
  await expect.poll(() => width("Agent")).toBeCloseTo(400, 0);
  expect(width("Terminal")).toBeCloseTo(terminal, 0);

  await button("Fold map").click();
  await expect.poll(() => width("Map")).toBeCloseTo(48, 0);
});

it("keeps each student's files under a key of their own", async () => {
  const stored = fakeStorage();
  await open();
  await page.getByRole("radio", { name: "4×" }).click({ force: true });
  await expect.element(page.getByRole("radio", { name: "4×" })).toBeChecked();
  await page.getByRole("textbox", { name: /^Message to the agent/ }).fill("Hi");
  await button("Ask at the base").click();
  await expect.poll(() => Object.keys(stored)).toEqual(["novedu-robot:u1:a1b2c3d4e5"]);
});

it("says so when the robot cannot start", async () => {
  vi.spyOn(console, "error").mockImplementationOnce(() => {});
  vi.spyOn(RobotSession, "open").mockRejectedValueOnce(new Error("no WebAssembly"));
  await open();
  await expect.element(page.getByText(/^The robot could not be started/)).toBeVisible();
});
