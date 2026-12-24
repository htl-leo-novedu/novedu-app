import { readFileSync } from "node:fs";
import { Bash, defineCommand } from "just-bash/browser";
import { describe, expect, it, vi } from "vitest";
import { version } from "@/robot-package/package.json";
import { type NodeHost, runNode, versionProblem } from "./node";

// The real engine and the real shell; only the robot is made up.

vi.mock("./quickjs", async () => {
  const wasm = await WebAssembly.compile(readFileSync("node_modules/quickjs-wasi/quickjs.wasm"));
  return { compileQuickJs: async () => wasm };
});

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function run(
  script: string,
  { args = "", host = {}, files = {}, signal = undefined as AbortSignal | undefined } = {},
) {
  let seconds = 0;
  const robot: NodeHost = {
    call: async ([name, argument]) => {
      await wait(1);
      if (name === "sleep") {
        seconds += Number(argument);
        return {};
      }
      return name === "gps" ? { x: 1, y: 2 } : { error: `cannot ${name}` };
    },
    now: () => seconds,
    ...host,
  };
  const bash = new Bash({
    cwd: "/home/robot",
    files: { "/home/robot/a.js": script, ...files },
    customCommands: [defineCommand("node", (words, ctx) => runNode(words, ctx, robot))],
  });
  const { stdout, stderr, exitCode } = await bash.exec(`node a.js ${args}`, { signal });
  return { out: stdout, err: stderr, exitCode, bash };
}

const CONNECT = 'import { connect } from "@novedu/robot"; const robot = await connect();';

describe("node", () => {
  it("runs a script with arguments, the robot and files", async () => {
    const { out, err, bash } = await run(
      `${CONNECT}
      import { readFile, writeFile } from "node:fs/promises";
      import { two } from "./lib/two.js";
      await writeFile("out.json", JSON.stringify([process.argv[2], two]));
      console.log(await robot.gps(), await readFile("out.json"));`,
      { args: "3", files: { "/home/robot/lib/two.js": "export const two = 2;" } },
    );
    expect(err).toBe("");
    expect(out).toBe('{"x":1,"y":2} ["3",2]\n');
    expect(await bash.fs.readFile("/home/robot/out.json")).toBe('["3",2]');
  });

  it("reads a script from the command line and from the standard input", async () => {
    const { bash } = await run("");
    expect((await bash.exec("node -e 'console.log(1)'; echo 'console.log(2)' | node")).stdout).toBe(
      "1\n2\n",
    );
    expect((await bash.exec("node b.js")).stderr).toBe("node: cannot find b.js\n");
    expect((await bash.exec("node --check a.js")).stderr).toContain("unknown option --check");
  });

  it("ends when nothing is left to wait for, like Node", async () => {
    const script = `import("@novedu/robot").then(async ({ connect }) => {
      const robot = await connect();
      await robot.sleep(1);
      setTimeout(() => console.log("late", Date.now()), 2000);
    });`;
    expect(await run(script)).toMatchObject({ out: "late 3000\n", exitCode: 0 });
  });

  it("does not see the page", async () => {
    const names = ["window", "document", "fetch", "localStorage", "WebSocket", "indexedDB"];
    const { out } = await run(
      `console.log(${JSON.stringify(names)}.filter((name) => name in globalThis).length);
      console.log(Function("return typeof window")(), typeof __call);`,
    );
    expect(out).toBe("0\nundefined undefined\n");
  });

  it.each([
    ["while (true) {}"],
    ["while (true) await null;"],
    [`${CONNECT} await robot.gps(); while (true) {}`],
    ["try { while (true) {} } catch {} finally { while (true) {} }"],
  ])("stops an endless loop: %s", async (script) => {
    const started = performance.now();
    const { err, exitCode } = await run(script);
    expect(err).toContain("without waiting for the robot");
    expect(exitCode).toBe(1);
    expect(performance.now() - started).toBeLessThan(3000);
  });

  it.each([
    ["const a = ;", /SyntaxError.*\n.*a\.js:1/],
    ['throw new Error("my own");', /^node: Error: my own\n.*a\.js:1/],
    ['const list = []; for (;;) list.push("x".repeat(1e5) + list.length);', /out of memory/],
    [`${CONNECT} await robot.drive(1);`, /robot\.drive: cannot drive/],
    [`${CONNECT} await robot.fly(1);`, /robot\.fly does not exist\. There is: drive, turn, stop/],
    [`${CONNECT} robot.drive(1);`, /robot\.drive: cannot drive/],
    ['require("fs");', /write: import \.\.\. from "fs"/],
    ['import "lodash";', /Cannot find module "lodash"/],
    ['import "@novedu/robot@99.0.0";', /built with @novedu\/robot 99\.0\.0/],
  ])("explains what is wrong with %s", async (script, why) => {
    const { err, exitCode } = await run(script);
    expect(err).toMatch(why);
    expect(err).not.toMatch(/wasm|https?:|file:/);
    expect(exitCode).toBe(1);
  });

  it("passes the exit code on", async () => {
    expect(await run("process.exit(3); console.log(1);")).toMatchObject({ out: "", exitCode: 3 });
    expect(await run("process.exitCode = 4; console.log(1);")).toMatchObject({
      out: "1\n",
      exitCode: 4,
    });
  });

  it("keeps the output of a script that is stopped at the limit", async () => {
    const limit = new AbortController();
    setTimeout(() => limit.abort(), 50);
    const script = `${CONNECT} console.log("started"); for (;;) await robot.sleep(1);`;
    expect(await run(script, { host: { limit: limit.signal } })).toMatchObject({
      out: "started\n",
      err: expect.stringContaining("took too long"),
      exitCode: 124,
    });
  });

  it("ends a drive that nobody waits for any more", async () => {
    let stopped = false;
    const call = (_command: string[], signal: AbortSignal) =>
      new Promise<object>(() => {
        signal.addEventListener("abort", () => {
          stopped = true;
        });
      });
    await run(`${CONNECT} robot.drive(100); process.exit();`, { host: { call } });
    expect(stopped).toBe(true);
  });
});

it("accepts scripts built for this version of the library or an older one", () => {
  expect(versionProblem(version)).toBeNull();
  expect(versionProblem("0.1.5", "0.2.0")).toBeNull();
  expect(versionProblem("0.2.1", "0.2.0")).toContain("the robot has 0.2.0");
  expect(versionProblem("0.9.0", "1.0.0")).toContain("Install @novedu/robot@1.0.0");
});
