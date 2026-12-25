import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The two server components of the robot: the student page and the teacher's detail body.
// The client part is replaced by a stub that shows its props: they reach the browser even
// where nothing renders them.

const loadRobot = vi.hoisted(() => vi.fn());
const modelUrls = vi.hoisted(() => vi.fn());
vi.mock("../server/fetch", () => ({ loadRobot, modelUrls }));
vi.mock("./robot-loader", () => ({
  RobotLoader: (props: object) => <div data-testid="robot" data-props={JSON.stringify(props)} />,
}));
// The button itself is tested in components/problem-button.browser.test.tsx.
vi.mock("@/components/problem-button", () => ({
  ProblemButton: ({ code }: { code: string }) => <div data-testid="problem">{code}</div>,
}));

import type { CodeEntry } from "@/lib/code-store";
import { robotModule } from "../server/module";
import { testRobot } from "../test-fixtures";
import { RenderRobot } from "./render-robot";

const entry = {
  code: "a1b2c3d4e5",
  module: "robot",
  fileUrl: "https://example.com/api/files/r",
  llm: null,
} as unknown as CodeEntry;

beforeEach(() => {
  loadRobot.mockResolvedValue({ ok: true, robot: testRobot() });
  modelUrls.mockResolvedValue([]);
});

const world = {
  area: { from: [-5, -5], to: [15, 15] },
  models: [
    { src: "capsule", hosted: true, at: [8, 8], radius: 1 },
    { src: "ghost", hosted: true, at: [12, 12], radius: 1 },
  ],
  tags: { A: [0, 4] },
};

describe("the student page", () => {
  const render = async () =>
    renderToStaticMarkup(await RenderRobot({ entry, code: entry.code, userId: "u1" }));

  it("gives the browser the activity, the code and the user, but not the model", async () => {
    loadRobot.mockResolvedValue({
      ok: true,
      robot: testRobot({ llm: { model: "SECRET-MODEL", provider: "Azure Foundry" } }),
    });
    const html = await render();
    expect(loadRobot).toHaveBeenCalledWith(entry.fileUrl);
    expect(html).toContain("MISSION-MARKER");
    expect(html).toContain("a1b2c3d4e5");
    expect(html).toContain("u1");
    expect(html).not.toMatch(/SECRET-MODEL|Azure Foundry/);
  });

  it("tells the browser where the 3D models are", async () => {
    const robot = testRobot({ world });
    loadRobot.mockResolvedValue({ ok: true, robot });
    modelUrls.mockResolvedValue(["/api/image-content/7", null]);
    expect(await render()).toContain("/api/image-content/7");
    expect(modelUrls).toHaveBeenCalledWith(robot, entry.fileUrl);
  });

  it("offers the technical problem button when the activity cannot be loaded", async () => {
    loadRobot.mockResolvedValue({ ok: false, message: "The file is gone." });
    const html = await render();
    expect(html).toContain("The file is gone.");
    expect(html).toContain('data-testid="problem">a1b2c3d4e5<');
    expect(html).not.toContain('data-testid="robot"');
  });
});

describe("the module", () => {
  const detail = async (fields: Partial<CodeEntry> = {}) =>
    renderToStaticMarkup(await robotModule.renderDetail({ ...entry, ...fields }, {}));

  it("has no runtime, so the chat route never serves it", () => {
    expect(robotModule.fileKind).toBe("robot");
    expect(robotModule.runtime).toBeUndefined();
  });

  it("shows the teacher the settings of the activity", async () => {
    loadRobot.mockResolvedValue({
      ok: true,
      robot: testRobot({ robot_access: ["tools", "node"], turn_on_spot: true }),
    });
    const html = await detail();
    expect(html).toContain("test-model");
    expect(html).toContain("tool calls, JavaScript with the robot library");
    expect(html).toContain("can turn on the spot");
    expect(html).toContain("nothing to review here");
  });

  it("shows the model that is set for the code", async () => {
    const html = await detail({ llm: { provider: "SCCH", model: "other-model" } });
    expect(html).toContain("other-model");
    expect(html).not.toContain("test-model");
  });

  it("names the 3D models that are not under Images", async () => {
    loadRobot.mockResolvedValue({ ok: true, robot: testRobot({ world }) });
    modelUrls.mockResolvedValue(["/api/image-content/7", null]);
    const html = await detail();
    expect(html).toContain("with the name ghost");
    expect(html).not.toContain("capsule");
  });

  it("says why an activity cannot be loaded", async () => {
    loadRobot.mockResolvedValue({ ok: false, message: "The file is gone." });
    expect(await detail()).toContain("The file is gone.");
  });
});
