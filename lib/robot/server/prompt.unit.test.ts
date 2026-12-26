import { Bash } from "just-bash/browser";
import { expect, it } from "vitest";
import type { RobotAccess } from "../activity/schema";
import { agentTools, robotSystemPrompt } from "./prompt";

const names = (tools: ReturnType<typeof agentTools>) => tools.map((tool) => tool.function.name);
const robot = (...robot_access: RobotAccess[]) => ({
  robot_access,
  turn_on_spot: false,
  night: false,
});

it("tells the model only about the ways the teacher allows", () => {
  expect(names(agentTools(robot("cli")))).toEqual(["bash"]);
  expect(names(agentTools(robot("tools")))).toContain("drive");
  expect(robotSystemPrompt("", robot("cli"))).toContain("robot --help");
  expect(robotSystemPrompt("", robot("cli"))).not.toContain("other tools");
  expect(robotSystemPrompt("", robot("tools"))).not.toContain("robot --help");
  expect(robotSystemPrompt("", robot("tools"))).toContain("No command in it reaches the robot");
  expect(robotSystemPrompt("", robot("node"))).toMatch(/robot\.d\.ts/);
  expect(robotSystemPrompt("", robot("node"))).not.toMatch(/robot --help|No command in it|no node/);
  expect(robotSystemPrompt("", robot("tools", "cli"))).not.toContain("robot.d.ts");
  expect(robotSystemPrompt("", robot("tools", "cli"))).toMatch(/other tools[\s\S]*robot --help/);
});

it("names only shell commands that exist, and says that bc does not", async () => {
  const prompt = robotSystemPrompt("", robot("cli"));
  const named =
    /shell commands work too \((.+?), bash scripts/.exec(prompt)?.[1]?.split(", ") ?? [];
  expect(named).toContain("awk");
  expect(prompt).toContain("There is no bc");
  const bash = new Bash({ defenseInDepth: false });
  const found = async (name: string) => (await bash.exec(`command -v ${name}`)).exitCode === 0;
  for (const name of named) expect(await found(name), name).toBe(true);
  expect(await found("bc")).toBe(false);
});

it("knows whether the robot can turn on the spot", () => {
  const settings = (turn_on_spot: boolean) => ({
    robot_access: ["tools"] satisfies RobotAccess[],
    turn_on_spot,
    night: false,
  });
  expect(robotSystemPrompt("", settings(false))).toContain("It cannot turn on the spot.");
  expect(robotSystemPrompt("", settings(true))).toContain("It can also turn on the spot.");
  expect(names(agentTools(settings(false)))).not.toContain("turn");
  expect(names(agentTools(settings(true)))).toContain("turn");
});

it("knows that it is night, and leaves it to the agent to find out about the light", () => {
  const night = { ...robot("cli"), night: true };
  expect(robotSystemPrompt("", night)).toContain("It is night on the site.");
  expect(robotSystemPrompt("", night)).not.toContain("robot light");
  expect(robotSystemPrompt("", robot("cli"))).not.toContain("night");
  expect(names(agentTools({ ...night, robot_access: ["tools"] }))).toContain("light");
});

it("gives the agent no task of its own, and does not name the file with the mission", () => {
  const without = robotSystemPrompt("", robot("tools", "cli", "node"));
  expect(without).toContain("You do only what the student tells you, in a message.");
  expect(without).toContain("say in one short sentence that you have nothing to do");
  expect(without).not.toMatch(/MISSION\.md|AGENTS\.md/);
  expect(robotSystemPrompt("Hurry.", robot("cli"))).toContain("or in the AGENTS.md below");
});

it("ends with the student's AGENTS.md, and leaves the heading out without one", () => {
  expect(robotSystemPrompt("\nAlways turn left.\n", robot("cli"))).toMatch(
    /# AGENTS\.md\n.*\n\nAlways turn left\.$/,
  );
  expect(robotSystemPrompt(" \n", robot("cli"))).not.toContain("# AGENTS.md");
});
