import { Bash } from "just-bash";
import { expect, it } from "vitest";
import { fixShell, undefinedAwkFunction } from "./shell-fixes";

it.each([
  ["BEGIN{print atan(1)}", "atan"],
  ["BEGIN{print atan2(1,2), sqrt(4)}", null],
  ["function abs(x){return x<0?-x:x} {print abs($1)}", null],
  ['/foo(bar)?/ {print "f(x)"} # g(1)', null],
  ["{if($1>2) print ($1)/2; while(i<3) i++}", null],
])("finds the unknown function in %s", (program, expected) => {
  expect(undefinedAwkFunction(program)).toBe(expected);
});

it("lets awk fail on it, and still runs the real awk", async () => {
  const bash = new Bash({ defenseInDepth: false });
  fixShell(bash);
  const bad = await bash.exec("echo 1 | awk '{print atan($1)}'");
  expect([bad.exitCode, bad.stderr]).toEqual([2, "awk: calling undefined function atan\n"]);
  const good = await bash.exec("echo 4,9 | awk -F, -v k=2 '{print sqrt($1)*k, $2}'");
  expect(good.stdout).toBe("4 9\n");
});

it("shows the real mode of a file in `ls -l`", async () => {
  const files = { "/w/a.sh": "", "/w/b.txt": "", "/w/d/c d.sh": "" };
  const bash = new Bash({ defenseInDepth: false, cwd: "/w", files });
  fixShell(bash);
  await bash.exec("chmod +x a.sh 'd/c d.sh'; chmod 600 b.txt");
  const modes = async (line: string) =>
    (await bash.exec(line)).stdout
      .split("\n")
      .filter((one) => one.startsWith("-"))
      .map((one) => `${one.slice(0, 10)} ${one.slice(42)}`);
  const [a, b, c] = ["-rwxr-xr-x a.sh", "-rw------- b.txt", "-rwxr-xr-x c d.sh"];
  expect(await modes("ls -l")).toEqual([a, b]);
  expect(await modes("ls -la . | cat")).toEqual([a, b]);
  expect(await modes("ls -l a.sh /w/b.txt")).toEqual(["-rw------- /w/b.txt", a]);
  expect(await modes("ls -l d")).toEqual([c]);
  expect(await modes("ls -lR")).toEqual([a, b, c]);
  expect(await modes("ls -l a.sh d")).toEqual([a, c]);
  expect(await modes("ls -lF a.sh")).toEqual([`${a}*`]);
  expect((await bash.exec("ls")).stdout).toBe("a.sh\nb.txt\nd\n");
});

it("accepts `trap`, so that a script which cleans up runs to its end", async () => {
  const bash = new Bash({ defenseInDepth: false, files: { "/tmp/.keep": "" } });
  fixShell(bash);
  const script = `set -euo pipefail
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
echo hi > "$tmp"
cat "$tmp"`;
  expect(await bash.exec(script)).toMatchObject({ stdout: "hi\n", stderr: "", exitCode: 0 });
});
