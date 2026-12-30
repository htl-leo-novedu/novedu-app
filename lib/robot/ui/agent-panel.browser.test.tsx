import { beforeEach, describe, expect, it } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import "@/app/globals.css";
import { bash, fakeStorage, openSession, shotAt } from "../session/test-session";
import { AgentPanel } from "./agent-panel";

// The conversation with the agent on a real session with a scripted model. What a mission
// does is tested in session/*.unit.test.ts; here only what the student sees of it.

const message = page.getByRole("textbox", { name: /^Message to the agent/ });
const button = (name: string) => page.getByRole("button", { name });
const log = page.getByRole("log");

async function open(options: Parameters<typeof openSession>[0] = {}) {
  const opened = await openSession(options);
  await render(<AgentPanel session={opened.session} />);
  return opened;
}

beforeEach(() => {
  fakeStorage();
});

describe("at the base", () => {
  it("shows the teacher's task and tips to the student, not to the agent", async () => {
    const { steps } = await open({ activity: { description: "**TASK-MARKER**" } });
    await expect.element(log.getByText("TASK-MARKER")).toBeVisible();
    await expect.element(log).not.toMatchTextContent("Prepare the files in the terminal");
    await expect.element(page.getByText(/the agent forgets this chat/)).toBeVisible();
    await message.fill("Hi");
    await button("Ask at the base").click();
    await expect.element(log).toMatchTextContent("Done.");
    await expect.element(log.getByText("TASK-MARKER")).not.toBeInTheDocument();
    expect(JSON.stringify(steps)).not.toContain("TASK-MARKER");
  });

  it("sends a message with Enter and shows the answer as Markdown", async () => {
    const { steps } = await open({ replies: ["I have **four** wheels."] });
    await expect.element(log).toMatchTextContent("Prepare the files in the terminal");
    await expect.element(button("Ask at the base")).toBeDisabled();

    await message.fill("What are you?");
    await userEvent.keyboard("{Enter}");
    await expect.element(log).toMatchTextContent("What are you?I have four wheels.");
    expect(log.element().querySelector("strong")?.textContent).toBe("four");
    await expect.element(message).toHaveValue("");
    expect(steps).toHaveLength(1);
  });

  it("keeps Shift+Enter for a new line", async () => {
    const { steps } = await open();
    await message.fill("one");
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}two");
    await expect.element(message).toHaveValue("one\ntwo");
    expect(steps).toHaveLength(0);
  });

  it("shows each command with its output and tells a tool call from a shell command", async () => {
    await open({
      activity: { robot_access: ["tools"] },
      replies: [bash("cat scripts/go.sh"), [{ id: "2", tool: "position", args: {} }]],
    });
    await message.fill("Go");
    await button("Ask at the base").click();
    await expect.element(log).toMatchTextContent("Done.");
    await expect.element(log.getByText("cat scripts/go.sh")).toBeVisible();
    await expect.element(log.getByText("echo go")).toBeVisible();
    await expect.element(log.getByText("Tool call")).toBeVisible();
  });

  it("shows a blocked message as the notice", async () => {
    await open({ replies: [{ ok: false, reason: "blocked", message: "BLOCKED-MARKER" }] });
    await message.fill("Bad");
    await button("Ask at the base").click();
    await expect.element(page.getByTestId("block-notice")).toMatchTextContent("BLOCKED-MARKER");
  });

  it("shows a step that failed three times as an error", async () => {
    const failed = { ok: false, reason: "failed", message: "No answer." } as const;
    await open({ replies: [failed, failed, failed] });
    await message.fill("Hi");
    await button("Ask at the base").click();
    await expect.element(page.getByRole("alert")).toMatchTextContent("No answer.");
  });

  it("stops the agent while it thinks", async () => {
    await open({ replies: ["never"] });
    await message.fill("Hi");
    await button("Ask at the base").click();
    await expect.element(page.getByText("Thinking…")).toBeVisible();
    await button("Stop").click();
    await expect.element(button("Ask at the base")).toBeVisible();
    await expect.element(page.getByText("Thinking…")).not.toBeInTheDocument();
  });

  it("shows a picture of the camera, and says when it is no longer kept", async () => {
    const { session } = await open();
    await session.runInTerminal("robot photo");
    await expect.element(page.getByRole("img")).toHaveAttribute("src", shotAt(0));
    await expect.element(page.getByRole("figure")).toMatchTextContent("the agent does not get it");
    session.pictures = {};
    await session.send("Hi");
    await expect.element(page.getByText("This picture is no longer kept.")).toBeVisible();
  });

  it("starts a new conversation only after the student confirmed it", async () => {
    const { session } = await open();
    await session.send("Hello");
    await button("New conversation").click();
    await expect.element(page.getByRole("dialog")).toMatchTextContent("All files stay.");
    expect(session.items).not.toHaveLength(0);
    await button("Start new conversation").click();
    await expect.element(log).toMatchTextContent("Prepare the files in the terminal");
  });
});

describe("a mission", () => {
  it("lets the student only watch", async () => {
    await open({ replies: ["never"] });
    await message.fill("Get the code of tag A.");
    await button("Start mission").click();
    await expect.element(page.getByRole("heading", { name: "Mission 1" }).first()).toBeVisible();
    await expect.element(page.getByText(/^You can.t reach the robot/)).toBeVisible();
    await expect.element(message).not.toBeInTheDocument();
    await expect.element(button("Stop")).not.toBeInTheDocument();
  });

  it("can start without a message", async () => {
    const { steps } = await open({ replies: ["I have nothing to do.", "never"] });
    await button("Start mission").click();
    await expect.element(log).toMatchTextContent("Mission 1No messageI have nothing to do.");
    expect(JSON.stringify(steps[0])).toContain("The student wrote no message.");
  });

  it("ends with the result of every goal", async () => {
    await open({ replies: [bash("robot drive 3 && robot drive -3")] });
    await message.fill("Forget the file.");
    await button("Start mission").click();
    await expect
      .element(page.getByRole("heading", { name: /^Mission 1 failed/ }))
      .toBeInTheDocument();
    await expect.element(log).toMatchTextContent("Ask the agent what it did not know.");
    await expect.element(log.getByRole("listitem")).toMatchTextContent("codes.json");
    await expect.element(log.getByRole("listitem")).toMatchTextContent("Failed");
    await expect.element(message).toBeVisible();
  });

  it("shows the tokens it used, also when it failed", async () => {
    const tokens = { input: 6_000, cached: 4_000, output: 250 };
    await open({
      replies: [
        {
          ok: true,
          text: "",
          calls: [...bash("ls", "1"), ...bash("robot drive 3 && robot drive -3", "2")],
          tokens,
        },
        { ok: true, text: "Back.", calls: [], tokens },
      ],
    });
    await button("Start mission").click();
    await expect
      .element(page.getByRole("heading", { name: /^Mission 1 failed/ }))
      .toBeInTheDocument();
    await expect
      .element(page.getByLabelText("Tokens of the mission"))
      .toMatchTextContent("Tokens12,500Input12,000Input from cache8,000Output500Tool calls2");
  });
});
