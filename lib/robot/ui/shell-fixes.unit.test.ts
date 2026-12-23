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
