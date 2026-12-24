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
        if ((name === "rm" || name === "mv") && written.includes(HOME)) {
          throw new Error("EACCES: the home directory cannot be removed");
        }
        // The shell knows EACCES ("Permission denied"); other codes end the whole command line.
        const refusal = inHome ? locked() : null;
        if (refusal) throw new Error(`EACCES: ${refusal}`);
        if ((name === "writeFile" || name === "appendFile") && inHome) {
          const added =
            typeof args[1] === "string"
              ? new TextEncoder().encode(args[1]).length
              : (args[1] as Uint8Array).length;
          const before = await this.raw.stat(paths[0] ?? "").catch(() => null);
          const replaced = name === "writeFile" ? (before?.size ?? 0) : 0;
          if (this.used - replaced + added > DISK_BYTES) {
            throw new Error("ENOSPC: the robot's disk is full");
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
