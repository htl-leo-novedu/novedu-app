// The robot's disk: one in-memory file system, seen through guards that keep the
// mission file unchanged, enforce the size and lock the files for whoever may not write.

import { type CpOptions, type IFileSystem, InMemoryFs } from "just-bash/browser";
import { MISSION_FILE } from "../activity/schema";

export const HOME = "/home/robot";
const TMP = "/tmp";
/** The limit of the home directory, and once more of /tmp. */
export const DISK_BYTES = 100_000;

const WRITES = new Set([
  "writeFile",
  "appendFile",
  "createExclusive",
  "mkdir",
  "rm",
  "cp",
  "mv",
  "chmod",
  "symlink",
  "link",
  "utimes",
]);

const isIn = (folder: string, path: string) => path === folder || path.startsWith(`${folder}/`);

/** Keeps the mode of a file that is written again; just-bash itself makes it a new file. */
class KeepModeFs extends InMemoryFs {
  private async keepMode(path: string, write: () => Promise<void>) {
    const before = await this.stat(path).catch(() => null);
    await write();
    if (before?.isFile) await this.chmod(path, before.mode);
  }

  override writeFile(...args: Parameters<InMemoryFs["writeFile"]>) {
    return this.keepMode(args[0], () => super.writeFile(...args));
  }

  override cp(from: string, to: string, options?: CpOptions) {
    return this.keepMode(to, () => super.cp(from, to, options));
  }
}

export class Disk {
  readonly raw = new KeepModeFs();
  used = 0;
  onChange: () => void = () => {};

  private isUserFile(path: string) {
    return path.startsWith(`${HOME}/`) && path !== `${HOME}/${MISSION_FILE}`;
  }

  private async measure() {
    this.used = (await this.sizeOf(HOME)) - (await this.sizeOf(`${HOME}/${MISSION_FILE}`));
  }

  /** The size of a file, or of everything in a folder. */
  private async sizeOf(path: string) {
    let size = 0;
    for (const one of this.raw.getAllPaths()) {
      if (!isIn(path, one)) continue;
      const stat = await this.raw.stat(one).catch(() => null);
      if (stat?.isFile) size += stat.size;
    }
    return size;
  }

  /** How many bytes a call adds to `folder`, where its target is. */
  private async growth(name: string, args: unknown[], folder: string) {
    const [path, second] = args as [string, unknown];
    if (name === "cp" || name === "mv") {
      const target = second as string;
      const moved = name === "mv" && isIn(folder, path);
      return moved ? 0 : (await this.sizeOf(path)) - (await this.sizeOf(target));
    }
    if (name !== "writeFile" && name !== "appendFile") return 0;
    const added =
      typeof second === "string"
        ? new TextEncoder().encode(second).length
        : (second as Uint8Array).length;
    return name === "writeFile" ? added - (await this.sizeOf(path)) : added;
  }

  /** The file system as one shell sees it. `locked` says why it may not write, or null. */
  view(locked: () => string | null): IFileSystem {
    const guard =
      (name: string, method: (...args: unknown[]) => Promise<unknown>) =>
      async (...args: unknown[]) => {
        const paths = args.filter((arg): arg is string => typeof arg === "string");
        // Only cp may name the mission file: as its source.
        const targets = name === "cp" ? paths.slice(1, 2) : paths.slice(0, 2);
        const written = name === "writeFile" || name === "appendFile" ? paths.slice(0, 1) : targets;
        const inHome = written.some((path) => isIn(HOME, path));
        if (written.includes(`${HOME}/${MISSION_FILE}`)) {
          throw new Error(`EACCES: ${MISSION_FILE} is read-only`);
        }
        // A folder above it would take the home directory along.
        const holdsHome = (path: string) => `${HOME}/`.startsWith(path === "/" ? path : `${path}/`);
        if ((name === "rm" || name === "mv") && written.some(holdsHome)) {
          throw new Error("EACCES: the home directory cannot be removed");
        }
        // The shell knows EACCES ("Permission denied"); other codes end the whole command line.
        const refusal = inHome ? locked() : null;
        if (refusal) throw new Error(`EACCES: ${refusal}`);
        const folder = [HOME, TMP].find((one) => isIn(one, written.at(-1) ?? ""));
        const growth = folder ? await this.growth(name, args, folder) : 0;
        if (folder && growth > 0) {
          const used = folder === HOME ? this.used : await this.sizeOf(folder);
          if (used + growth > DISK_BYTES) {
            throw new Error(`ENOSPC: ${folder === HOME ? "the robot's disk" : folder} is full`);
          }
        }
        const result = await method.apply(this.raw, args);
        if (inHome) {
          await this.measure();
          this.onChange();
        }
        return result;
      };
    return new Proxy(this.raw, {
      get: (target, property) => {
        const value = Reflect.get(target, property, target);
        if (typeof value !== "function") return value;
        return typeof property === "string" && WRITES.has(property)
          ? guard(property, value)
          : value.bind(target);
      },
    });
  }

  async read(path: string): Promise<string | null> {
    try {
      return await this.raw.readFile(`${HOME}/${path}`);
    } catch {
      return null;
    }
  }

  /** Every file of the student and the agent, by its path in the home directory. */
  async files(): Promise<Record<string, string>> {
    const files: Record<string, string> = {};
    for (const path of this.raw.getAllPaths().sort()) {
      if (!this.isUserFile(path)) continue;
      const stat = await this.raw.stat(path).catch(() => null);
      if (stat?.isFile) files[path.slice(HOME.length + 1)] = await this.raw.readFile(path);
    }
    return files;
  }

  /** Those of `files()` that may be run as a command. */
  async executables(): Promise<string[]> {
    const paths: string[] = [];
    for (const path of Object.keys(await this.files())) {
      const stat = await this.raw.stat(`${HOME}/${path}`).catch(() => null);
      if (stat && stat.mode & 0o111) paths.push(path);
    }
    return paths;
  }

  /** Deletes everything the student and the agent may have written, past the guards. */
  async empty() {
    for (const folder of [HOME, TMP]) {
      for (const name of await this.raw.readdir(folder).catch(() => [])) {
        await this.raw.rm(`${folder}/${name}`, { recursive: true, force: true });
      }
    }
  }

  /** Writes past the guards: the start content and the restored files. */
  async fill(files: Record<string, string>, executables: string[] = []) {
    await this.raw.mkdir(HOME, { recursive: true });
    await this.raw.mkdir(TMP, { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      const parent = path.split("/").slice(0, -1).join("/");
      if (parent) await this.raw.mkdir(`${HOME}/${parent}`, { recursive: true });
      await this.raw.writeFile(`${HOME}/${path}`, content);
    }
    for (const path of executables) await this.raw.chmod(`${HOME}/${path}`, 0o755);
    await this.measure();
    this.onChange();
  }
}
