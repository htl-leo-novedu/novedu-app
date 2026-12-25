import { spawn } from "node:child_process";
import type { Server } from "node:http";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startFixturesServer } from "../../test-fixtures/serve.mjs";

// Integration tests that invoke the REAL built CLI binary the way a user would
// (`node dist/main.js …`), asserting stdout + exit code. Local-file cases read the
// synthetic fixtures under `test-fixtures/activities/`; the served-URL cases fetch
// them from a local fixtures server (no network). Runs in CI via `npm run test:cli`
// (qa.yml).
//
// Run via `npm run test:cli` — it builds the CLI first, so `dist/main.js` exists.

const cli = fileURLToPath(new URL("../dist/main.js", import.meta.url));
const tutorsDir = fileURLToPath(new URL("../../test-fixtures/activities/tutors/", import.meta.url));
const quizzesDir = fileURLToPath(
  new URL("../../test-fixtures/activities/quizzes/", import.meta.url),
);
const writingsDir = fileURLToPath(
  new URL("../../test-fixtures/activities/writings/", import.meta.url),
);
const codingDir = fileURLToPath(new URL("../../test-fixtures/activities/coding/", import.meta.url));
const robotDir = fileURLToPath(new URL("../../test-fixtures/activities/robot/", import.meta.url));

// The served-URL cases point the CLI at a local fixtures server, reachable by
// the spawned child on 127.0.0.1 — fully offline.
let fixtures: { server: Server; baseUrl: string } | undefined;
beforeAll(async () => {
  fixtures = await startFixturesServer(0);
});
afterAll(async () => {
  // `fixtures` stays undefined when beforeAll fails — guard so the teardown
  // doesn't bury the root cause under a TypeError.
  const server = fixtures?.server;
  if (server) await new Promise<void>((resolve) => server.close(() => resolve()));
});

function fixturesBaseUrl(): string {
  if (!fixtures) throw new Error("fixtures server not started");
  return fixtures.baseUrl;
}

interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

function runCli(args: string[]): Promise<Run> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [cli, ...args], { env: process.env });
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

// One valid and one broken file per kind, plus the document-level fragment
// blocks over a `file:` scheme with a RELATIVE ref. In-process, `runValidate`
// pins the structured results (validate.unit.test.ts); here the binary proves the
// bundle carries each kind's validator, the exit code and the printed summary.
const LOCAL_CASES: [file: string, kind: string, exitCode: number, output: string][] = [
  [`${tutorsDir}test-tutor.yaml`, "tutor", 0, "Valid tutor"],
  [`${tutorsDir}broken-tutor.yaml`, "tutor", 1, "Invalid tutor"],
  [`${tutorsDir}test-fragments-a.yaml`, "fragment", 0, "Valid fragment file"],
  [`${tutorsDir}broken-template-fragments.yaml`, "fragment", 1, "FRAGMENT_TEMPLATE_ERROR"],
  [`${quizzesDir}test-quiz.yaml`, "quiz", 0, "Valid quiz"],
  [`${quizzesDir}broken-quiz.yaml`, "quiz", 1, "QUIZ_SCHEMA_ERROR"],
  [`${quizzesDir}fragments-quiz.yaml`, "quiz", 0, "Valid quiz"],
  [`${quizzesDir}comprehension-quiz.yaml`, "quiz", 0, "Valid quiz"],
  [`${quizzesDir}broken-comprehension-quiz.yaml`, "quiz", 1, 'The speaker "Klaus"'],
  [`${writingsDir}test-writing.yaml`, "writing", 0, "Valid writing activity"],
  [`${writingsDir}broken-writing.yaml`, "writing", 1, "WRITING_SCHEMA_ERROR"],
  [`${writingsDir}fragments-writing.yaml`, "writing", 0, "Valid writing activity"],
  [`${codingDir}test-coding.yaml`, "coding", 0, "Valid coding activity"],
  [`${codingDir}broken-coding.yaml`, "coding", 1, "CODING_SCHEMA_ERROR"],
  [`${codingDir}fragments-coding.yaml`, "coding", 0, "Valid coding activity"],
  [`${robotDir}test-robot.yaml`, "robot", 0, "Valid robot activity"],
  [`${robotDir}broken-robot.yaml`, "robot", 1, "ROBOT_SCHEMA_ERROR"],
];

describe("novedu-cli validate — local files", () => {
  it.each(LOCAL_CASES)("%s --kind %s exits %i", async (file, kind, exitCode, output) => {
    const { code, stdout } = await runCli(["validate", file, "--kind", kind]);

    expect(code).toBe(exitCode);
    expect(stdout).toContain(output);
  });

  it("defaults to --kind tutor and emits raw JSON with --json", async () => {
    const { code, stdout } = await runCli(["validate", `${tutorsDir}test-tutor.yaml`, "--json"]);

    expect(code).toBe(0);
    expect(JSON.parse(stdout).ok).toBe(true);
  });

  it("rejects an invalid --kind", async () => {
    const { code, stderr } = await runCli([
      "validate",
      `${tutorsDir}test-tutor.yaml`,
      "--kind",
      "bogus",
    ]);

    expect(code).toBe(1);
    expect(stderr).toContain("Invalid --kind");
  });
});

describe("novedu-cli validate — served URLs", () => {
  it.each([
    ["test-tutor.yaml", 0, "Valid tutor"],
    ["broken-tutor.yaml", 1, "Invalid tutor"],
  ])("%s served over HTTP exits %i", async (file, exitCode, output) => {
    const { code, stdout } = await runCli(["validate", `${fixturesBaseUrl()}/tutors/${file}`]);

    expect(code).toBe(exitCode);
    expect(stdout).toContain(output);
  });
});
