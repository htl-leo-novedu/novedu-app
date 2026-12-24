// The robot's disk: one in-memory file system, seen through guards that keep the
// mission file unchanged, enforce the size and lock the files for whoever may not write.

import { type IFileSystem, InMemoryFs } from "just-bash/browser";
import { MISSION_FILE } from "../activity/schema";

export const HOME = "/home/robot";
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

export class Disk {
  readonly raw = new InMemoryFs();
  used = 0;
  onChange: () => void = () => {};

  private isUserFile(path: string) {
    return path.startsWith(`${HOME}/`) && path !== `${HOME}/${MISSION_FILE}`;
  }

  private async measure() {
    let used = 0;
    for (const path of this.raw.getAllPaths()) {
      if (!this.isUserFile(path)) continue;
      const stat = await this.raw.stat(path).catch(() => null);
      if (stat?.isFile) used += stat.size;
    }
    this.used = used;
  }

  /** The size of a file, or of everything in a folder. */
  private async sizeOf(path: string) {
    let size = 0;
    for (const one of this.raw.getAllPaths()) {
      if (one !== path && !one.startsWith(`${path}/`)) continue;
      const stat = await this.raw.stat(one).catch(() => null);
      if (stat?.isFile) size += stat.size;
    }
    return size;
  }

  /** How many bytes a call adds to the home directory. */
  private async growth(name: string, args: unknown[]) {
    const [path, second] = args as [string, unknown];
    if (name === "cp" || name === "mv") {
      const target = second as string;
      const moved = name === "mv" && path.startsWith(`${HOME}/`);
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
        const inHome = written.some((path) => path === HOME || path.startsWith(`${HOME}/`));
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
        const growth = inHome ? await this.growth(name, args) : 0;
        if (growth > 0 && this.used + growth > DISK_BYTES) {
          throw new Error("ENOSPC: the robot's disk is full");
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

  /** Deletes everything the student and the agent may have written, past the guards. */
  async empty() {
    for (const folder of [HOME, "/tmp"]) {
      for (const name of await this.raw.readdir(folder).catch(() => [])) {
        await this.raw.rm(`${folder}/${name}`, { recursive: true, force: true });
      }
    }
  }

  /** Writes past the guards: the start content and the restored files. */
  async fill(files: Record<string, string>) {
    await this.raw.mkdir(HOME, { recursive: true });
    for (const [path, content] of Object.entries(files)) {
      const parent = path.split("/").slice(0, -1).join("/");
      if (parent) await this.raw.mkdir(`${HOME}/${parent}`, { recursive: true });
      await this.raw.writeFile(`${HOME}/${path}`, content);
    }
    await this.measure();
    this.onChange();
  }
}
