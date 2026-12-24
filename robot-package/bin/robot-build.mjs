#!/usr/bin/env node
// robot-build src/main.ts dist/goto.js: makes one JavaScript file for the robot. The
// library stays outside, because the robot has its own; the file asks for a fitting version.

import { readFileSync } from "node:fs";
import { build } from "esbuild";

const [entry, outfile] = process.argv.slice(2);
if (!entry || !outfile) {
  console.error("usage: robot-build <script.ts> <file.js>");
  process.exit(2);
}
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const ON_THE_ROBOT = ["node:fs/promises", "fs/promises"];

const robotOnly = {
  name: "robot-only",
  setup({ onResolve }) {
    onResolve({ filter: /^@novedu\/robot$/ }, () => ({
      path: `@novedu/robot@${version}`,
      external: true,
    }));
    onResolve({ filter: /^@novedu\/robot\// }, ({ path }) => ({
      errors: [{ text: `${path} is only for tests, the robot does not have it` }],
    }));
    onResolve({ filter: /^node:|^fs(\/|$)/ }, ({ path }) =>
      ON_THE_ROBOT.includes(path)
        ? { path, external: true }
        : { errors: [{ text: `The robot has no ${path}, only ${ON_THE_ROBOT[0]}` }] },
    );
  },
};

try {
  const { metafile } = await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: "esm",
    platform: "neutral",
    mainFields: ["module", "main"],
    target: "es2023",
    plugins: [robotOnly],
    metafile: true,
  });
  const bytes = Object.values(metafile.outputs)[0].bytes;
  console.log(`${outfile}: ${(bytes / 1000).toFixed(1)} KB. Upload it to the robot.`);
} catch {
  // esbuild has printed what is wrong.
  process.exit(1);
}
