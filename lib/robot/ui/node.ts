// The command `node` on the robot. It runs a script in QuickJS, a JavaScript engine of its
// own inside WebAssembly, so the script reaches nothing of the page: no DOM, no network, no
// sign-in. It gets the library @novedu/robot, its files and a clock in the robot's time.

import type { CommandContext } from "just-bash/browser";
import { EvalFlags, type JSValueHandle, QuickJS } from "quickjs-wasi";
import { version } from "@/robot-package/package.json";
import { LIBRARY_JS } from "@/robot-package/src/on-robot.generated";
import { compileQuickJs } from "./quickjs";

/** Real time a script may calculate without waiting; the page stands still meanwhile. */
const SLICE_MS = 500;
const MEMORY_BYTES = 32 * 1024 * 1024;
const MAX_OUTPUT_CHARS = 1_000_000;

export interface NodeHost {
  /** Runs a subcommand of `robot` and answers its JSON. */
  call(command: string[], signal: AbortSignal): Promise<object>;
  /** The robot's time in seconds. */
  now(): number;
  sleep(seconds: number): Promise<void>;
  /** Ends the script but keeps its output. */
  limit?: AbortSignal;
}

interface NodeResult {
  stdout: string;
  stderr: string;
  exitCode: number;
}

const ROBOT = "@novedu/robot";
const MODULES: Record<string, string> = {
  [ROBOT]: `${LIBRARY_JS}
export const connect = async () => createRobot((name, args) => __host([name, ...args]));`,
  "node:fs/promises": `const io = async (op, ...args) => {
  const { error, text } = await __host(["fs", op, ...args.map(String)]);
  if (error) throw new Error(error);
  return text;
};
export const readFile = (path) => io("read", path);
export const writeFile = (path, text) => io("write", path, text);
export const appendFile = (path, text) => io("append", path, text);
export default { readFile, writeFile, appendFile };`,
};
const ALIASES: Record<string, string> = { "fs/promises": "node:fs/promises" };

/** What every script finds; `__call` and the other functions come from `run`. */
const GLOBALS = `{
  const call = __call, print = __print, leave = __leave, argv = __argv;
  for (const name of ["__call", "__print", "__leave", "__argv"]) delete globalThis[name];
  const show = (value) =>
    typeof value === "string" ? value
    : value instanceof Error ? value + "\\n" + value.stack
    : typeof value === "object" ? JSON.stringify(value)
    : String(value);
  const log = (isError) => (...values) => print(isError, values.map(show).join(" "));
  globalThis.console = {
    log: log(false), info: log(false), debug: log(false), error: log(true), warn: log(true),
  };
  globalThis.__host = async (command) => call(JSON.stringify(command));
  const cleared = new Set();
  let timers = 0;
  globalThis.setTimeout = (work, ms = 0, ...args) => {
    const id = ++timers;
    __host(["sleep", String(ms / 1000)]).then(() => cleared.has(id) || work(...args));
    return id;
  };
  globalThis.clearTimeout = (id) => void cleared.add(id);
  globalThis.process = {
    argv, env: {}, exitCode: 0,
    exit(code) { process.exitCode = code ?? process.exitCode; leave(); throw new Error("exit"); },
  };
  globalThis.require = (name) => {
    throw new Error('require() does not exist here, write: import ... from "' + name + '"');
  };
}`;

/** Why a script built for this version of the library cannot run here, or null. */
export function versionProblem(wanted: string, own = version): string | null {
  const [a, b] = [wanted, own].map((text) => text.split(".").map(Number));
  const [major = 0, minor = 0, patch = 0] = a ?? [];
  const [ownMajor = 0, ownMinor = 0, ownPatch = 0] = b ?? [];
  if (major === ownMajor && (ownMinor - minor || ownPatch - patch) >= 0) return null;
  return `This script was built with ${ROBOT} ${wanted}, the robot has ${own}. Install ${ROBOT}@${own}, then build and upload it again.`;
}

/** Runs `node script.js`, `node -e "…"` or a script from the standard input. */
export async function runNode(
  args: string[],
  ctx: CommandContext,
  host: NodeHost,
): Promise<NodeResult> {
  const [first, ...rest] = args.filter((arg) => arg !== "--input-type=module");
  if (first === "-e" || first === "--eval") {
    return run(rest[0] ?? "", `${ctx.cwd}/[eval]`, rest.slice(1), ctx, host);
  }
  if (first === undefined || first === "-") {
    return run(String(ctx.stdin ?? ""), `${ctx.cwd}/[stdin]`, rest, ctx, host);
  }
  const fail = (why: string) => ({ stdout: "", stderr: `node: ${why}\n`, exitCode: 1 });
  if (first.startsWith("-")) return fail(`unknown option ${first}, usage: node <script.js>`);
  const file = ctx.fs.resolvePath(ctx.cwd, first);
  try {
    return await run(await ctx.fs.readFile(file), file, rest, ctx, host);
  } catch (error) {
    if (await ctx.fs.exists(file)) throw error;
    return fail(`cannot find ${first}`);
  }
}

let engine: Promise<WebAssembly.Module> | null = null;

async function run(
  source: string,
  file: string,
  args: string[],
  ctx: CommandContext,
  host: NodeHost,
): Promise<NodeResult> {
  engine ??= compileQuickJs();
  const wasm = await engine.catch((error) => {
    engine = null;
    throw error;
  });
  // Loading a module is synchronous, reading the disk is not.
  const files = new Map<string, string>();
  for (const path of ctx.fs.getAllPaths()) {
    if (/^\/(home|tmp)\/.*\.m?js$/.test(path)) files.set(path, await ctx.fs.readFile(path));
  }

  const output = { stdout: "", stderr: "" };
  /** How the script ended, unless it just came to its end. */
  let failure: string | null = null;
  let left = false;
  let sliceEnd = Number.POSITIVE_INFINITY;
  let openCalls = 0;
  let mainDone = false;
  let ended = false;
  let finish = () => {};
  const end = new Promise<void>((resolve) => {
    finish = () => {
      ended = true;
      resolve();
    };
  });
  const cleanUp = new AbortController();
  const signal = AbortSignal.any([
    cleanUp.signal,
    ...(ctx.signal ? [ctx.signal] : []),
    ...(host.limit ? [host.limit] : []),
  ]);

  let vm: QuickJS;
  const describe = (error: JSValueHandle) =>
    error.isObject
      ? `${error.toString()}\n${error.getProp("stack").consume((stack) => stack.toString())}`
      : error.toString();
  let unhandled: string | null = null;
  vm = await QuickJS.create({
    wasm,
    memoryLimit: MEMORY_BYTES,
    interruptHandler: () => {
      if (left) return true;
      if (performance.now() <= sliceEnd) return false;
      failure ??= `the script calculated for ${SLICE_MS / 1000} seconds without waiting for the robot and was stopped`;
      return true;
    },
    onUnhandledRejection: (_promise, reason, isHandled) => {
      unhandled = isHandled ? null : describe(reason);
    },
    // Date runs in the robot's time.
    wasi: (memory) => ({
      clock_time_get(_clock: number, _precision: bigint, at: number) {
        new DataView(memory.buffer).setBigUint64(at, BigInt(Math.round(host.now() * 1e9)), true);
        return 0;
      },
    }),
    moduleLoader: {
      normalize: (base, name) => {
        if (name.startsWith(".")) return ctx.fs.resolvePath(base.replace(/\/[^/]*$/, ""), name);
        const [, wanted] = /^@novedu\/robot@(.+)$/.exec(name) ?? [];
        const problem = wanted === undefined ? null : versionProblem(wanted);
        if (problem) throw new Error(problem);
        return wanted === undefined ? (ALIASES[name] ?? name) : ROBOT;
      },
      load: (name) => {
        const code = Object.hasOwn(MODULES, name) ? MODULES[name] : files.get(name);
        if (code !== undefined) return code;
        throw new Error(
          `Cannot find module "${name}". There is ${Object.keys(MODULES).join(", ")} and your own .js files.`,
        );
      },
    },
  });

  /** Lets the script calculate for one slice at most. */
  const slice = <T>(work: () => T): T => {
    sliceEnd = performance.now() + SLICE_MS;
    try {
      return work();
    } finally {
      sliceEnd = Number.POSITIVE_INFINITY;
    }
  };
  /** The script's turn, after something it waited for has happened. */
  const goOn = () => {
    if (ended) return;
    try {
      slice(() => vm.executePendingJobs());
    } catch {
      // An interrupt; `failure` or `left` says why.
    }
    failure ??= unhandled;
    // Like Node: a script ends when it waits for nothing any more.
    if (failure || left || (mainDone && openCalls === 0)) finish();
  };
  const define = (name: string, work: (...args: JSValueHandle[]) => JSValueHandle) =>
    vm.newFunction(name, work).consume((handle) => vm.setProp(vm.global, name, handle));

  async function answer(command: string[]): Promise<object> {
    const [name, ...rest] = command;
    if (name === "sleep") {
      const seconds = Number(rest[0]);
      if (!Number.isFinite(seconds)) return { error: `"${rest[0]}" is not a number` };
      await host.sleep(seconds);
      return {};
    }
    if (name !== "fs") return host.call(command, signal);
    const [op, path = "", text = ""] = rest;
    const target = ctx.fs.resolvePath(ctx.cwd, path);
    try {
      if (op === "read") return { text: await ctx.fs.readFile(target) };
      await (op === "write" ? ctx.fs.writeFile(target, text) : ctx.fs.appendFile(target, text));
      return {};
    } catch (error) {
      return { error: error instanceof Error ? error.message : "the file cannot be used" };
    }
  }

  define("__print", (isError, text) => {
    const stream = isError?.toBoolean() ? "stderr" : "stdout";
    if (output[stream].length < MAX_OUTPUT_CHARS) output[stream] += `${text?.toString()}\n`;
    return vm.undefined;
  });
  define("__leave", () => {
    left = true;
    return vm.undefined;
  });
  define("__call", (json) => {
    // As JSON: vm.dump() of an array leaves an exception behind that a later call throws.
    const command = JSON.parse(json?.toString() ?? "[]") as string[];
    const promise = vm.newPromise();
    openCalls++;
    void answer(command)
      .catch((error) => ({ error: error instanceof Error ? error.message : "failed" }))
      .then((result) => {
        openCalls--;
        if (ended) return;
        vm.hostToHandle(result).consume((handle) => promise.resolve(handle));
        goOn();
      });
    return promise.handle;
  });
  vm.hostToHandle(["node", file, ...args]).consume((handle) =>
    vm.setProp(vm.global, "__argv", handle),
  );

  signal.addEventListener("abort", finish, { once: true });
  if (signal.aborted) finish();
  try {
    if (!ended) {
      vm.evalCode(GLOBALS).dispose();
      const main = slice(() => vm.evalCode(source, file, EvalFlags.TYPE_MODULE));
      vm.markPromiseHandled(main);
      vm.resolvePromise(main).then(
        (result) => {
          if (ended) return;
          mainDone = true;
          if ("error" in result) failure ??= describe(result.error);
          if (failure || openCalls === 0) finish();
        },
        () => {}, // The engine was closed before the script came to its end.
      );
      goOn();
    }
    await end;
  } catch (error) {
    // Thrown before the script ran: wrong syntax, or a module that does not exist.
    if (!left) failure ??= error instanceof Error ? `${error}\n${error.stack ?? ""}` : "failed";
    ended = true;
  }

  left = false; // Or the next line would be interrupted too.
  let exitCode = 0;
  if (host.limit?.aborted) {
    failure = "stopped, it took too long. This is what it printed until then";
    exitCode = 124;
  } else if (failure === null) {
    exitCode = vm.evalCode("Number(process.exitCode) || 0").consume((code) => code.toNumber());
  } else exitCode = 1;
  if (failure !== null) {
    // Lines about the engine and the page say nothing to a student.
    const lines = (failure as string)
      .split("\n")
      .filter((line) => !/https?:|file:|wasm/.test(line));
    output.stderr += `node: ${[...new Set(lines)].join("\n").trimEnd()}\n`;
  }
  // A drive that nobody waits for any more ends with its script.
  cleanUp.abort();
  vm.dispose();
  return { ...output, exitCode };
}
