import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";
import { render } from "vitest-browser-react";
import "@/app/globals.css";
import "./robot.css";
import { bash, fakeStorage, openSession } from "../session/test-session";
import { TerminalPanel } from "./terminal-panel";

// The terminal with its editor, with the real @wterm, just-bash and CodeMirror: these tests
// also notice when a new version of them no longer fits together (docs/robot.md).

const panel = page.getByRole("region", { name: "Terminal" });
const button = (name: string) => page.getByRole("button", { name, exact: true });
const status = page.getByRole("status");

async function open(options: Parameters<typeof openSession>[0] = {}) {
  const opened = await openSession(options);
  await render(
    <div style={{ display: "flex", width: 800, height: 600 }}>
      <TerminalPanel session={opened.session} open setOpen={() => {}} />
    </div>,
  );
  await expect.element(panel).toMatchTextContent("robot:~$");
  return opened;
}

const type = (text: string) => userEvent.keyboard(text);

beforeEach(() => {
  fakeStorage();
});

describe("the terminal", () => {
  it("runs commands on the robot's disk", async () => {
    await open();
    await type("cat MISSION.md{Enter}");
    await expect.element(panel).toMatchTextContent("MISSION-MARKER");
    await type("cd scripts && ls{Enter}");
    await expect.element(panel).toMatchTextContent("go.sh");
    await expect.element(panel).toMatchTextContent("robot:~/scripts$");
  });

  it("shows the student's help instead of the shell's", async () => {
    await open();
    await type("help{Enter}");
    await expect.element(panel).toMatchTextContent("vim");
    await expect.element(panel).toMatchTextContent("restore");
  });

  it("keeps what is typed while a command runs", async () => {
    const { session } = await open();
    await type("robot drive 1{Enter}echo typed-ahead > a.txt{Enter}");
    await expect.poll(() => session.disk.read("a.txt")).toBe("typed-ahead\n");
  });

  it("ends a running command with Ctrl+C", async () => {
    const { session } = await open({ stopped: true });
    await type("robot drive 3{Enter}");
    await expect.element(status).toMatchTextContent("Running robot drive 3");
    await type("{Control>}c{/Control}");
    await expect.element(status).toMatchTextContent("help shows all commands");
    expect(session.robot.driving).toBe(false);
  });

  it("downloads a file", async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    await open();
    await type("download scripts/go.sh{Enter}");
    await expect.poll(() => click.mock.contexts[0]).toMatchObject({ download: "go.sh" });
    click.mockRestore();
  });
});

describe("vim", () => {
  it("edits a file and saves it with a line break at the end", async () => {
    const { session } = await open();
    await type("vim new.md{Enter}");
    await expect.element(panel).toMatchTextContent("new.md");
    await expect.element(panel.getByText(/saves the file and closes vim/)).toBeVisible();
    await type("ihello{Escape}:wq{Enter}");
    await expect.poll(() => session.disk.read("new.md")).toBe("hello\n");
    await expect.element(panel.getByText(/saves the file and closes vim/)).not.toBeInTheDocument();
    // The keys go to the terminal again.
    await type("cat new.md{Enter}");
    await expect.element(panel).toMatchTextContent("cat new.md hello");
  });

  it("does not quit with unsaved changes unless it is forced", async () => {
    const { session } = await open();
    await type("vim AGENTS.md{Enter}");
    await expect.element(panel.getByText(/saves the file and closes vim/)).toBeVisible();
    await type("ddiother{Escape}:q{Enter}");
    await expect.element(panel).toMatchTextContent("E37: No write since last change");
    await type(":q!{Enter}");
    await expect.poll(() => session.editor).toBeNull();
    expect(await session.disk.read("AGENTS.md")).toBe("AGENTS-MARKER\n");
  });

  it("only shows the mission file", async () => {
    await open();
    await type("vim MISSION.md{Enter}");
    await expect.element(panel).toMatchTextContent("[read-only]");
    await type(":w{Enter}");
    await expect.element(panel).toMatchTextContent("E45");
  });
});

describe("the buttons", () => {
  const upload = (...files: File[]) =>
    userEvent.upload(panel.element().querySelector("input[type=file]") as Element, files);

  it("uploads files and says why one was refused", async () => {
    const { session } = await open();
    await upload(new File(["hi"], "up.txt"));
    await expect.element(status).toMatchTextContent("Uploaded: up.txt");
    expect(await session.disk.read("up.txt")).toBe("hi");
    await upload(new File(["x".repeat(200_000)], "big.txt"));
    await expect.element(status).not.toMatchTextContent("Uploaded");
    expect(await session.disk.read("big.txt")).toBeNull();
  });

  it("resets the disk after naming the files that are lost", async () => {
    const { session } = await open();
    await session.runInTerminal("echo x > mine.txt; echo y > AGENTS.md");
    await button("Reset").click();
    await expect.element(page.getByRole("dialog")).toMatchTextContent("mine.txt");
    await button("Reset files").click();
    await expect.element(status).toMatchTextContent("original state");
    expect(await session.disk.read("mine.txt")).toBeNull();
    expect(await session.disk.read("AGENTS.md")).toBe("AGENTS-MARKER\n");
  });

  it("offers neither on a mission", async () => {
    const { session } = await open({ replies: [bash("ls"), "never"] });
    void session.startMission("Go.");
    await expect.element(status).toMatchTextContent("Files are read-only");
    await expect.element(button("Reset")).not.toBeInTheDocument();
    await expect.element(button("Upload")).not.toBeInTheDocument();
    await expect.element(button("Download")).toBeVisible();
  });
});
