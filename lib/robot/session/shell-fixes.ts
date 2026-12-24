// Two places where just-bash answers differently from the shell students know, made to
// fail the way a real one does. Used for the agent's shell and the terminal alike.

import { type Bash, type CustomCommand, defineCommand } from "just-bash/browser";

const AWK_WORDS = new Set(
  (
    "if while for do else switch case return print printf in getline exit delete function func " +
    "atan2 cos exp int log rand sin sqrt srand gensub gsub index length match split sprintf sub " +
    "substr tolower toupper close fflush system strftime systime mktime asort asorti and or xor " +
    "lshift rshift compl strtonum patsplit isarray typeof"
  ).split(" "),
);

/** The first function an awk program calls that neither awk nor the program knows. */
export function undefinedAwkFunction(program: string): string | null {
  const code = program
    .replace(/"(?:\\.|[^"\\])*"/g, '""')
    .replace(/(^|[(,;{!~&|\n]\s*)\/(?:\\.|[^/\\\n])+\//g, "$1")
    .replace(/#.*/g, "");
  const own = new Set([...code.matchAll(/\bfunc(?:tion)?\s+(\w+)/g)].map((match) => match[1]));
  for (const [, name = ""] of code.matchAll(/(?<![\w$])([A-Za-z_]\w*)\(/g)) {
    if (!AWK_WORDS.has(name) && !own.has(name)) return name;
  }
  return null;
}

/** The program among awk's arguments; null when it comes from a file. */
function awkProgram(args: string[]): string | null {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? "";
    if (arg === "-f" || arg.startsWith("--file")) return null;
    if (arg === "-F" || arg === "-v") i++;
    else if (arg === "--") return args[i + 1] ?? null;
    else if (!arg.startsWith("-") || arg === "-") return arg;
  }
  return null;
}

type Command = Exclude<CustomCommand, { load: unknown }>;

export function fixShell(bash: Bash) {
  // just-bash's awk calls an unknown function without a word and goes on with an empty
  // value, which turned wrong maths into a robot that never steers.
  const { commands } = bash as unknown as { commands: Map<string, Command> };
  const awk = commands.get("awk");
  if (awk) {
    bash.registerCommand(
      defineCommand("awk", async (args, ctx) => {
        const unknown = undefinedAwkFunction(awkProgram(args) ?? "");
        return unknown
          ? { stdout: "", stderr: `awk: calling undefined function ${unknown}\n`, exitCode: 2 }
          : awk.execute(args, ctx);
      }),
    );
  }
  // Their own message talks to the developer who bundled just-bash.
  for (const name of ["python3", "python"]) {
    bash.registerCommand(
      defineCommand(name, async () => ({
        stdout: "",
        stderr: `bash: ${name}: command not found\n`,
        exitCode: 127,
      })),
    );
  }
}
