import { expect, it } from "vitest";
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
  expect(names(agentTools(["cli"]))).toEqual(["bash"]);
  expect(names(agentTools(["tools"]))).toContain("drive");
  expect(robotSystemPrompt("", ["cli"])).toContain("robot --help");
  expect(robotSystemPrompt("", ["cli"])).not.toContain("other tools");
  expect(robotSystemPrompt("", ["tools"])).not.toContain("robot --help");
  expect(robotSystemPrompt("", ["tools"])).toContain("No command in it reaches the robot");
  expect(robotSystemPrompt("", ["node"])).toMatch(/robot\.d\.ts/);
  expect(robotSystemPrompt("", ["node"])).not.toMatch(/robot --help|No command in it|no node/);
  expect(robotSystemPrompt("", ["tools", "cli"])).not.toContain("robot.d.ts");
  expect(robotSystemPrompt("", ["tools", "cli"])).toMatch(/other tools[\s\S]*robot --help/);
});
