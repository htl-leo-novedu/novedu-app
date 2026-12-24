import { expect, it } from "vitest";
import type { RobotAccess } from "../activity/schema";
import { fromCompletion, RobotStepInput, toChatMessage } from "./messages";
import { agentTools, robotSystemPrompt } from "./prompt";

const call = (id: string, name: string, args: string) => ({
  id,
  type: "function",
  function: { name, arguments: args },
});

it("passes the calls of the model on and hands them back unchanged", () => {
  const tool_calls = [
    call("1", "bash", '{"command":"ls"}'),
    call("2", "drive", '{"metres":2,"steer":-10}'),
  ];
  const answer = fromCompletion(JSON.stringify({ choices: [{ message: { tool_calls } }] }));
  expect(answer?.calls).toEqual([
    { id: "1", command: "ls" },
    { id: "2", tool: "drive", args: { metres: 2, steer: -10 } },
  ]);
  const messages = [{ role: "agent", text: "", calls: answer?.calls }];
  const [message] = RobotStepInput.parse({ code: "x", agentsMd: "", messages }).messages;
  expect(message && toChatMessage(message)).toMatchObject({ role: "assistant", tool_calls });
});

it("survives calls that cannot be read", () => {
  const tool_calls = [
    call("1", "bash", "{"),
    call("2", "drive", "null"),
    call("3", "a b", "{}"),
    call("4", "gps", ""),
  ];
  const answer = fromCompletion(JSON.stringify({ choices: [{ message: { tool_calls } }] }));
  expect(answer?.calls).toEqual([
    { id: "1", command: "" },
    { id: "2", tool: "unknown", args: {} },
    { id: "3", tool: "unknown", args: {} },
    { id: "4", tool: "gps", args: {} },
  ]);
});

it("tells the model only about the ways the teacher allows", () => {
  const names = (tools: ReturnType<typeof agentTools>) => tools.map((tool) => tool.function.name);
  const robot = (...robot_access: RobotAccess[]) => ({ robot_access, turn_on_spot: false });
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

it("knows whether the robot can turn on the spot", () => {
  const prompt = (turn_on_spot: boolean) =>
    robotSystemPrompt("", { robot_access: ["cli"], turn_on_spot });
  expect(prompt(false)).toContain("It cannot turn on the spot.");
  expect(prompt(true)).toContain("It can also turn on the spot.");
});
