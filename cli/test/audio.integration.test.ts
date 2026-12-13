import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startFixturesServer } from "../../test-fixtures/serve.mjs";

// `codes generate-audio` end to end through the REAL built CLI binary against the
// fixtures server's fake `/api/codes/<code>/generate-audio` (fixed codes, see
// test-fixtures/serve.mjs). Pins which requests a run makes, in which order, and the one
// JSON report: stdout and exit 0 when everything worked, stderr and exit 1 otherwise.
//
// Run via `npm run test:cli` — it builds the CLI first, so `dist/main.js` exists.

const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));

// The fixtures remember what a run generated, so every test gets its own server.
let fixtures: Awaited<ReturnType<typeof startFixturesServer>>;

beforeEach(async () => {
  fixtures = await startFixturesServer(0);
});

afterEach(async () => {
  await new Promise<void>((resolve) => fixtures.server.close(() => resolve()));
});

function generateAudio(
  ...args: string[]
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(
      process.execPath,
      [cli, "codes", "generate-audio", ...args, "--server", fixtures.baseUrl],
      { env: { ...process.env, NOVEDU_TOKEN: "integration-test-token" } },
    );
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => {
      stdout += d;
    });
    child.stderr.on("data", (d) => {
      stderr += d;
    });
    child.on("error", reject);
    child.on("close", (code) => resolvePromise({ code: code ?? -1, stdout, stderr }));
  });
}

/** The requests of a run: "GET", or the question id of a POST. */
function requests(): unknown[] {
  return fixtures.audioRequests.map(({ method, body }) =>
    method === "GET" ? "GET" : (body as { question: string }).question,
  );
}

const CACHED_INTRO = { question: "intro", status: "cached", characters: 0 };
const BROKEN = { question: "broken", status: "failed", message: "Speech unavailable." };
const generated = (question: string) => ({ question, status: "generated", characters: 407 });

describe("novedu-cli codes generate-audio", () => {
  it("--dry-run only lists the questions", async () => {
    const run = await generateAudio("audio1", "--dry-run");
    expect(run).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(run.stdout).results).toEqual([
      { question: "intro", status: "cached" },
      { question: "ch1/dialogue", status: "missing" },
      { question: "broken", status: "missing" },
      { question: "outro", status: "missing" },
    ]);
    expect(requests()).toEqual(["GET"]);
  });

  it("generates what is missing and goes on after a failed question", async () => {
    const run = await generateAudio("audio1");
    expect(run).toMatchObject({ code: 1, stdout: "" });
    expect(JSON.parse(run.stderr)).toEqual({
      results: [CACHED_INTRO, generated("ch1/dialogue"), BROKEN, generated("outro")],
    });
    expect(requests()).toEqual(["GET", "ch1/dialogue", "broken", "outro"]);
  });

  it("only retries the gaps when it runs again", async () => {
    await generateAudio("audio1");
    fixtures.audioRequests.splice(0);

    const run = await generateAudio("audio1");
    expect(run.code).toBe(1);
    expect(requests()).toEqual(["GET", "broken"]);
  });

  it.each([
    ["no audio questions", "audioempty", []],
    ["nothing missing", "audiodone", [CACHED_INTRO]],
  ])("succeeds without generating when there is/are %s", async (_label, code, results) => {
    const run = await generateAudio(code);
    expect(run).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(run.stdout)).toEqual({ results });
    expect(requests()).toEqual(["GET"]);
  });

  it("--question asks for exactly these questions, in the given order", async () => {
    const run = await generateAudio(
      ...["audio1", "--question", "outro"],
      ...["--question", "ch1/dialogue", "--question", "intro"],
    );
    expect(run).toMatchObject({ code: 0, stderr: "" });
    expect(JSON.parse(run.stdout)).toEqual({
      results: [generated("outro"), generated("ch1/dialogue"), CACHED_INTRO],
    });
    expect(requests()).toEqual(["outro", "ch1/dialogue", "intro"]);
  });

  it("stops at a rejected sign-in", async () => {
    const run = await generateAudio("audio403");
    expect(run).toMatchObject({ code: 1, stdout: "" });
    const report = JSON.parse(run.stderr);
    expect(report.message).toEqual(expect.any(String));
    expect(report.results).toHaveLength(1);
    expect(requests()).toEqual(["GET", "intro"]);
  });

  it("reports an unknown code", async () => {
    const run = await generateAudio("nope");
    expect(run).toMatchObject({ code: 1, stdout: "" });
    expect(JSON.parse(run.stderr)).toEqual({ message: "No code with that name." });
  });

  it("rejects --dry-run together with --question before any request", async () => {
    const run = await generateAudio("audio1", "--dry-run", "--question", "intro");
    expect(run.code).not.toBe(0);
    expect(requests()).toEqual([]);
  });
});
