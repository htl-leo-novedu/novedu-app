import { randomBytes } from "node:crypto";
import { lstat, open, readFile, rename, rm, unlink } from "node:fs/promises";
import path from "node:path";
import { type StorageFailure, verifyStorageRoot } from "@/lib/image-fs";

// The cache of generated quiz audio: one MP3 per distinct speech input at
// `<IMAGE_STORAGE_ROOT>/tts/<sha256>.mp3` (docs/files.md, "Quiz audio"). The file IS the
// cache entry; there are no database rows or metadata files.
//
// Only a missing file in a healthy directory is a cache miss. A missing mount, a missing
// `tts/` or any other I/O problem is a storage failure, and callers must never answer it
// with a synthesis. Nothing here creates the root or `tts/` (`npm run images:init-root`).
//
// SERVER-ONLY: uses node:fs.

/** About ten minutes at 48 kbit/s, where Azure cuts a recording off. */
export const MAX_RECORDING_BYTES = 3_500_000;

const KEY_PATTERN = /^[0-9a-f]{64}$/;

type Located = { ok: true; directory: string; file: string } | StorageFailure;

function failure(error: unknown): StorageFailure {
  return {
    ok: false,
    reason: "error",
    detail: error instanceof Error ? error.message : String(error),
  };
}

function isMissing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === "ENOENT";
}

// `turbopackIgnore` as in lib/image-fs.ts: these paths are never build inputs.
async function locate(key: string): Promise<Located> {
  const check = await verifyStorageRoot("tts");
  if (!check.ok) return { ok: false, reason: "unavailable", detail: check.detail };
  if (!KEY_PATTERN.test(key)) return failure("Malformed recording key.");
  const directory = path.join(/*turbopackIgnore: true*/ check.root, "tts");
  return {
    ok: true,
    directory,
    file: path.join(/*turbopackIgnore: true*/ directory, `${key}.mp3`),
  };
}

/** Whether the final file is there. Anything but a regular file or nothing throws. */
async function isPresent(file: string): Promise<boolean> {
  try {
    const info = await lstat(/*turbopackIgnore: true*/ file);
    if (!info.isFile()) throw new Error("The recording is not a regular file.");
    if (info.size === 0 || info.size > MAX_RECORDING_BYTES) {
      throw new Error("The recording has an impossible size.");
    }
    return true;
  } catch (error) {
    if (isMissing(error)) return false;
    throw error;
  }
}

export async function hasRecording(
  key: string,
): Promise<{ ok: true; exists: boolean } | StorageFailure> {
  const at = await locate(key);
  if (!at.ok) return at;
  try {
    return { ok: true, exists: await isPresent(at.file) };
  } catch (error) {
    return failure(error);
  }
}

/** The whole MP3, or `null` when there is no recording. */
export async function readRecording(
  key: string,
): Promise<{ ok: true; audio: Uint8Array<ArrayBuffer> | null } | StorageFailure> {
  const at = await locate(key);
  if (!at.ok) return at;
  try {
    if (!(await isPresent(at.file))) return { ok: true, audio: null };
    // A copy as a plain Uint8Array: server actions do not serialize a Buffer.
    return { ok: true, audio: new Uint8Array(await readFile(/*turbopackIgnore: true*/ at.file)) };
  } catch (error) {
    return isMissing(error) ? { ok: true, audio: null } : failure(error);
  }
}

/**
 * Stores a complete, validated MP3: a temporary file in the same directory, then a
 * rename, so a reader never sees a partial recording. A recording that is already there
 * is kept, because a student may be reading it.
 */
export async function writeRecording(
  key: string,
  audio: Uint8Array,
): Promise<{ ok: true } | StorageFailure> {
  const at = await locate(key);
  if (!at.ok) return at;
  const temporary = path.join(
    /*turbopackIgnore: true*/ at.directory,
    `.tmp-${randomBytes(8).toString("hex")}`,
  );
  try {
    const handle = await open(/*turbopackIgnore: true*/ temporary, "wx");
    try {
      await handle.writeFile(audio);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (await isPresent(at.file)) return { ok: true };
    try {
      await rename(/*turbopackIgnore: true*/ temporary, at.file);
    } catch (error) {
      // Over SMB a rename can lose against a concurrent writer of the same recording.
      if (!(await isPresent(at.file))) throw error;
    }
    return { ok: true };
  } catch (error) {
    return failure(error);
  } finally {
    // After a successful rename there is nothing left to remove.
    await rm(/*turbopackIgnore: true*/ temporary, { force: true }).catch(() => {});
  }
}

/**
 * Removes a recording; one that is already gone is fine. Looks again afterwards: over
 * SMB a file that a student is reading can survive a delete that reported success.
 */
export async function deleteRecording(key: string): Promise<{ ok: true } | StorageFailure> {
  const at = await locate(key);
  if (!at.ok) return at;
  try {
    await unlink(/*turbopackIgnore: true*/ at.file);
  } catch (error) {
    if (!isMissing(error)) return failure(error);
  }
  try {
    await lstat(/*turbopackIgnore: true*/ at.file);
    return failure("The recording is still there after the delete.");
  } catch (error) {
    return isMissing(error) ? { ok: true } : failure(error);
  }
}
