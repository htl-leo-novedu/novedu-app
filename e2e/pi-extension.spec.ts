import { execFile, fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { mintCode, VALID_CODING_URL } from "./code.utils";
import { query } from "./db";
import { deletePrincipal, signInFreshStudent } from "./principal.utils";

const run = promisify(execFile);
const pi = resolve("node_modules/.bin/pi");

// Exercise the classroom command against the exact artifact from this checkout.
// The registry only serves this one package, even before its first public release.
async function installExtension(home: string, env: NodeJS.ProcessEnv) {
  const { stdout } = await run("npm", [
    "pack",
    "--json",
    "--ignore-scripts",
    "--workspace",
    "@novedu/pi",
    "--pack-destination",
    home,
  ]);
  const [{ filename, integrity }] = JSON.parse(stdout);
  const archive = await readFile(join(home, filename));
  const manifest = JSON.parse(await readFile("pi-extension/package.json", "utf8"));
  const { name, version } = manifest;
  const server = createServer((request, response) => {
    const path = request.url?.replace(/%2f/gi, "/");
    if (path === `/${filename}`) {
      response.writeHead(200, { "content-type": "application/octet-stream" }).end(archive);
    } else if (path === `/${name}`) {
      const dist = { tarball: `${registry}${filename}`, integrity };
      response.writeHead(200, { "content-type": "application/json" }).end(
        JSON.stringify({
          name,
          "dist-tags": { latest: version },
          versions: { [version]: { ...manifest, dist } },
        }),
      );
    } else {
      response.writeHead(404).end();
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Missing test registry port");
  const registry = `http://127.0.0.1:${address.port}/`;
  try {
    const options = {
      cwd: home,
      env: {
        ...env,
        npm_config_registry: registry,
        npm_config_audit: "false",
        npm_config_fetch_retries: "0",
      },
      timeout: 30000,
    };
    await run(pi, ["install", "npm:@novedu/pi"], options);
    await run(pi, ["install", "npm:@novedu/pi"], options);
    const installed = await run(pi, ["list"], options);
    expect(installed.stdout.match(/npm:@novedu\/pi\b/g)).toHaveLength(1);
  } finally {
    server.close();
  }
}

test("installed Pi extension signs in, enables a lesson and runs a tool on a cold start", {
  tag: ["@live", "@live-db"],
}, async ({ page, baseURL }) => {
  if (!baseURL) throw new Error("Expected the local test server");
  const student = await signInFreshStudent(page.context(), "Pi student");
  const code = await mintCode({ module: "coding", file: VALID_CODING_URL });
  const home = await mkdtemp(join(tmpdir(), "novedu-pi-"));
  const profile = join(home, "profile");
  const cwd = join(home, "exercise");
  const env: NodeJS.ProcessEnv = {
    NODE_ENV: "test",
    PATH: process.env.PATH,
    HOME: home,
    PI_CODING_AGENT_DIR: profile,
    PI_SKIP_VERSION_CHECK: "1",
    NOVEDU_SERVER: baseURL,
  };
  try {
    await mkdir(cwd);
    await installExtension(home, env);

    const child = fork(resolve("e2e/pi-session.mts"), [code], {
      cwd,
      env,
      execArgv: [],
      timeout: 90000,
    });
    const exit = once(child, "exit");
    try {
      const [link] = await Promise.race([once(child, "message"), exit]);
      expect(typeof link).toBe("string");
      const url = new URL(link);
      expect(url.origin).toBe(baseURL);
      expect(url.pathname).toBe("/device");
      await page.goto(url.href);
      await page.getByRole("button", { name: "Approve", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Approved" })).toBeVisible();
      expect((await exit)[0]).toBe(0);
    } finally {
      if (child.exitCode === null) child.kill();
    }

    // The --server choice has to win *before* Pi resolves --model. Close
    // stdin because Pi also accepts prompts through a pipe.
    const result = run(
      pi,
      [
        "--server",
        baseURL,
        "--model",
        `novedu/${code}`,
        "--tools",
        "write",
        "--no-context-files",
        "--no-skills",
        "--no-prompt-templates",
        "-p",
        '[tool:write {"path":"sum.js","content":"export const sum = (a,b) => a+b;"}]',
      ],
      { cwd, env: { ...env, NOVEDU_SERVER: "http://localhost:1" }, timeout: 45000 },
    );
    result.child.stdin?.end();
    const { stdout } = await result;
    expect(stdout).toContain("Fake LLM received the tool result");
    expect(await readFile(join(cwd, "sum.js"), "utf8")).toContain("a+b");
    const files = await readdir(profile, { recursive: true });
    const history = files.filter((name) => name.endsWith(".jsonl"));
    expect(history.length).toBeGreaterThan(0);
    const auth = await readFile(join(profile, "auth.json"), "utf8");
    const token = JSON.parse(auth).novedu.access;
    expect(typeof token).toBe("string");
    for (const file of files.filter((name) => /\.jsonl?$/.test(name))) {
      const text = await readFile(join(profile, file), "utf8");
      expect(text.includes("nvk-"), file).toBe(false);
      if (file !== "auth.json") expect(text.includes(token), file).toBe(false);
      if (history.includes(file)) expect(text.includes("test-model"), file).toBe(false);
    }
  } finally {
    await rm(home, { recursive: true, force: true });
    await query("DELETE FROM novedu_coding_keys WHERE user_id = $1", [student.id]);
    await deletePrincipal(student.id);
  }
});
