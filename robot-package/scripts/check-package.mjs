// Packs the package, installs it into an empty project like a student does, and there
// type-checks a script, tests it and builds the file for the robot. Before every release:
// `npm run check:package --workspace @novedu/robot`.

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const here = join(import.meta.dirname, "..");
const project = mkdtempSync(join(tmpdir(), "novedu-robot-"));
const run = (command, args, cwd = project) =>
  execFileSync(command, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

try {
  const [{ filename }] = JSON.parse(
    run("npm", ["pack", "--json", "--pack-destination", project], here),
  );
  const { devDependencies } = JSON.parse(readFileSync(join(here, "../package.json"), "utf8"));
  const file = (name, content) => writeFileSync(join(project, name), content);
  file("package.json", '{ "private": true, "type": "module" }');
  run("npm", [
    ...["install", "--no-audit", "--no-fund", "--silent", "-D", `./${filename}`],
    ...["typescript", "@types/node"].map((name) => `${name}@${devDependencies[name]}`),
  ]);
  file(
    "main.ts",
    `import { connect, type Robot } from "@novedu/robot";
export async function forward(robot: Robot) {
  return (await robot.drive(2, { steer: 10 })).result;
}
if (process.argv[2] === "go") console.log(await forward(await connect()));
`,
  );
  file(
    "test.ts",
    `import { simulate } from "@novedu/robot/simulator";
import { forward } from "./main.ts";
const robot = await simulate({ tags: { A: [0, 3] } });
console.log(await forward(robot), await robot.nfc.read());
`,
  );
  const options = "--noEmit --strict --module nodenext --target es2023 --types node";
  run("npx", ["tsc", ...options.split(" "), "--allowImportingTsExtensions", "main.ts", "test.ts"]);
  const answer = run("node", ["test.ts"]).trim();
  if (answer !== "done TEST-A") throw new Error(`the simulation answered: ${answer}`);
  run("npx", ["robot-build", "main.ts", "forward.js"]);
  const built = readFileSync(join(project, "forward.js"), "utf8");
  if (!/from "@novedu\/robot@\d/.test(built) || built.length > 2000) {
    throw new Error(`the built file looks wrong:\n${built}`);
  }
  console.log(`${filename} works in an empty project.`);
} finally {
  rmSync(project, { recursive: true, force: true });
}
