import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { verifyStorageRoot } from "@/lib/image-fs";

// Only called with the session owner and an ID returned from the private library.
export async function mediaFile(owner: string, id: string, create = false) {
  if (!/^[a-zA-Z0-9_-]+$/.test(owner) || !/^[a-f0-9-]{36}$/.test(id))
    throw new Error("Invalid media key");
  const check = await verifyStorageRoot("media");
  if (!check.ok) throw new Error("Media storage unavailable");
  const dir = path.join(/*turbopackIgnore: true*/ check.root, "media", owner);
  if (create) {
    await mkdir(/*turbopackIgnore: true*/ dir).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "EEXIST") throw e;
    });
  }
  if (!(await lstat(/*turbopackIgnore: true*/ dir)).isDirectory())
    throw new Error("Invalid media directory");
  return path.join(/*turbopackIgnore: true*/ dir, `${id}.mp3`);
}

export async function readMediaFile(owner: string, id: string) {
  const file = await mediaFile(owner, id);
  if (!(await lstat(/*turbopackIgnore: true*/ file)).isFile()) throw new Error("Invalid recording");
  return new Uint8Array(await readFile(/*turbopackIgnore: true*/ file));
}

export async function removeMediaFile(owner: string, id: string) {
  await rm(/*turbopackIgnore: true*/ await mediaFile(owner, id), { force: true });
}

// Write outside the transaction. Only the still-current attempt may rename.
export async function stageRecording(
  file: string,
  audio: Uint8Array,
  commit: (publish: () => Promise<void>) => Promise<void>,
) {
  const temp = `${file}.${randomUUID()}.tmp`;
  try {
    await writeFile(/*turbopackIgnore: true*/ temp, audio, { flag: "wx" });
    await commit(() => rename(/*turbopackIgnore: true*/ temp, file));
  } finally {
    await rm(/*turbopackIgnore: true*/ temp, { force: true }).catch(() => {});
  }
}
