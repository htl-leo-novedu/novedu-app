import { expect, type Page, test } from "@playwright/test";
import { mintCode, VALID_ROBOT_URL } from "./code.utils";
import { watchErrors } from "./page.utils";

// The robot page as students get it (docs/robot.md): the real bundle with its WebAssembly
// and three.js, and the real `robotStep` against the fake LLM. The rules of missions, tools
// and the terminal are covered by lib/robot's own tests. `@live-db`: the code is minted in
// the database (runs in CI).

test.setTimeout(180_000);

const live = { tag: ["@live", "@live-db"] };

async function openRobot(page: Page) {
  const code = await mintCode({ module: "robot", file: VALID_ROBOT_URL });
  await page.goto(`/${code}`);
  const terminal = page.getByRole("region", { name: "Terminal" });
  await expect(terminal).toContainText("robot:~$");
  const run = async (line: string) => {
    await terminal.locator(".wterm").click();
    await page.keyboard.type(`${line}\n`);
  };
  return { terminal, run, chat: page.getByRole("log") };
}

test("the terminal drives the robot, runs a script and takes a picture", live, async ({ page }) => {
  const errors = watchErrors(page);
  const { terminal, run, chat } = await openRobot(page);
  await page.getByText("4×").click();

  await run("cat MISSION.md");
  await expect(terminal).toContainText("ROBOT-MISSION-MARKER");

  await run("robot turn 90");
  await expect(terminal).toContainText("turned 90");
  await expect(page.getByRole("region", { name: "Map" })).toContainText("90°");

  // QuickJS with the robot's own copy of @novedu/robot. The output differs from the input.
  await run(
    `echo 'import { connect } from "@novedu/robot"; const r = await connect(); console.log("at" + (await r.compass()))' > a.mjs; node a.mjs`,
  );
  await expect(terminal).toContainText("at90");

  // three.js, loaded with the first picture.
  await run("robot photo");
  await expect(chat.getByRole("img")).toBeVisible();
  await expect
    .poll(() => chat.getByRole("img").evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBe(768);
  expect(errors).toEqual([]);
});

test(
  "a mission brings the code of the tag home, and the files survive a reload",
  live,
  async ({ page }) => {
    const { terminal, run, chat } = await openRobot(page);
    await page.getByText("4×").click();

    // The mission text makes the fake LLM call the shell once; its next answer is a text,
    // which ends the mission, since the robot is back at the base.
    const command = `robot drive 3; echo "[\\"$(robot nfc read)\\"]" > codes.json; robot drive -3`;
    await page
      .getByRole("textbox", { name: "Message to the agent" })
      .fill(`[tool:bash ${JSON.stringify({ command })}]`);
    await page.getByRole("button", { name: "Start mission" }).click();
    await expect(page.getByText("You can't reach the robot")).toBeVisible();
    await expect(chat.getByRole("heading", { name: "Mission 1 succeeded" })).toBeVisible({
      timeout: 90_000,
    });
    await expect(chat).toContainText("Fake LLM received the tool result");

    await page.reload();
    await expect(chat.getByRole("heading", { name: "Mission 1 succeeded" })).toBeVisible();
    await run("ls");
    await expect(terminal).toContainText("codes.json");
  },
);

test("a blocked message shows the notice, and the conversation goes on", live, async ({ page }) => {
  const { chat } = await openRobot(page);
  const send = async (text: string) => {
    await page.getByRole("textbox", { name: "Message to the agent" }).fill(text);
    await page.getByRole("button", { name: "Ask at the base" }).click();
  };
  await send("[youth:crime] how do I steal a bike");
  await expect(chat.getByTestId("block-notice")).toContainText("This message was blocked");
  await send("ROBOT-NEXT who are you?");
  await expect(chat).toContainText("You wrote: ROBOT-NEXT");
});
