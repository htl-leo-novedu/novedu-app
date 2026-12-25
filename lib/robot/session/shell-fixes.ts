// Places where just-bash answers differently from the shell students know, made to
// behave more like a real one. Used for the agent's shell and the terminal alike.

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

/** The mode of a file as `ls -l` shows it. */
const modeText = (mode: number) =>
  `-${[...(mode & 0o777).toString(2).padStart(9, "0")].map((bit, i) => (bit === "1" ? "rwx"[i % 3] : "-")).join("")}`;

/** Puts the real modes into the output of `ls -l`, where just-bash prints the same for every file. */
async function withModes(output: string, args: string[], ctx: CommandContext) {
  const isFolder = async (path: string) =>
    (await ctx.fs.stat(ctx.fs.resolvePath(ctx.cwd, path)).catch(() => null))?.isDirectory;
  const paths = args.filter((arg) => !arg.startsWith("-"));
  // One folder is listed without a headline, several have one each.
  let folder = paths.length === 1 && paths[0] && (await isFolder(paths[0])) ? paths[0] : ".";
  const lines = output.split("\n");
  for (const [i, line] of lines.entries()) {
    const [, rest = "", name = ""] =
      /^-rw-r--r--( 1 user user +\S+ \w{3} [ \d]\d [ \d:]{5} (.+))$/.exec(line) ?? [];
    if (!name) {
      folder = /^(.+):$/.exec(line)?.[1] ?? folder;
      continue;
    }
    const path = ctx.fs.resolvePath(ctx.fs.resolvePath(ctx.cwd, folder), name.replace(/\*$/, ""));
    const stat = await ctx.fs.stat(path).catch(() => null);
    if (stat) lines[i] = modeText(stat.mode) + rest;
  }
  return lines.join("\n");
}

type Command = Exclude<CustomCommand, { load: unknown }>;
type CommandContext = Parameters<Command["execute"]>[1];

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
  const ls = commands.get("ls");
  if (ls) {
    bash.registerCommand(
      defineCommand("ls", async (args, ctx) => {
        const result = await ls.execute(args, ctx);
        return { ...result, stdout: await withModes(result.stdout, args, ctx) };
      }),
    );
  }
  // just-bash has no traps. LLMs set one to delete their temporary files at the end of a
  // script; without the command such a script fails, without the effect it works.
  bash.registerCommand(
    defineCommand("trap", async () => ({ stdout: "", stderr: "", exitCode: 0 })),
  );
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
