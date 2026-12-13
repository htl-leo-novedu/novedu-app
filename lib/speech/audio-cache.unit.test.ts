import * as fs from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { initImageRoot } from "../../scripts/lib/image-root.mjs";

const faults = vi.hoisted(() => ({
  rename: undefined as undefined | (() => Promise<void>),
  unlink: undefined as undefined | (() => Promise<void>),
}));
vi.mock("node:fs/promises", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...actual,
    rename: (...args: Parameters<typeof actual.rename>) =>
      faults.rename ? faults.rename() : actual.rename(...args),
    unlink: (...args: Parameters<typeof actual.unlink>) =>
      faults.unlink ? faults.unlink() : actual.unlink(...args),
  };
});

const { deleteRecording, hasRecording, MAX_RECORDING_BYTES, readRecording, writeRecording } =
  await import("@/lib/speech/audio-cache");
const { verifyImageRoot } = await import("@/lib/image-fs");

const KEY = "a".repeat(64);
const bytes = (text: string) => new TextEncoder().encode(text);
let root: string;
const cached = () => fs.readdir(path.join(root, "tts"));

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(tmpdir(), "novedu-tts-"));
  await initImageRoot(root);
  vi.stubEnv("IMAGE_STORAGE_ROOT", root);
});

afterEach(async () => {
  faults.rename = undefined;
  faults.unlink = undefined;
  await fs.rm(root, { recursive: true, force: true });
});

describe("the audio cache", () => {
  it("stores, finds, reads and deletes a recording", async () => {
    expect(await hasRecording(KEY)).toEqual({ ok: true, exists: false });
    expect(await readRecording(KEY)).toEqual({ ok: true, audio: null });

    expect(await writeRecording(KEY, bytes("mp3"))).toEqual({ ok: true });
    expect(await cached()).toEqual([`${KEY}.mp3`]);
    expect(await hasRecording(KEY)).toEqual({ ok: true, exists: true });
    const read = await readRecording(KEY);
    expect(read).toEqual({ ok: true, audio: bytes("mp3") });
    // A Buffer would not survive the way to the browser.
    expect(read.ok && read.audio?.constructor).toBe(Uint8Array);

    expect(await deleteRecording(KEY)).toEqual({ ok: true });
    expect(await deleteRecording(KEY)).toEqual({ ok: true });
    expect(await hasRecording(KEY)).toEqual({ ok: true, exists: false });
  });

  it("keeps an existing recording and drops the new one", async () => {
    await writeRecording(KEY, bytes("first"));
    expect(await writeRecording(KEY, bytes("second"))).toEqual({ ok: true });
    expect(await readRecording(KEY)).toEqual({ ok: true, audio: bytes("first") });
    expect(await cached()).toEqual([`${KEY}.mp3`]);
  });

  it("accepts a failed rename when another teacher's recording appeared meanwhile", async () => {
    faults.rename = async () => {
      await fs.writeFile(path.join(root, "tts", `${KEY}.mp3`), "other");
      throw new Error("EPERM");
    };
    expect(await writeRecording(KEY, bytes("mine"))).toEqual({ ok: true });
    expect(await readRecording(KEY)).toEqual({ ok: true, audio: bytes("other") });
    expect(await cached()).toEqual([`${KEY}.mp3`]);
  });

  it("leaves nothing behind when a write fails", async () => {
    faults.rename = async () => {
      throw new Error("no space left");
    };
    expect(await writeRecording(KEY, bytes("mp3"))).toMatchObject({ ok: false, reason: "error" });
    expect(await cached()).toEqual([]);
  });

  it("reports a delete that fails, or that SMB only promised", async () => {
    await writeRecording(KEY, bytes("mp3"));
    faults.unlink = async () => {
      throw new Error("EBUSY");
    };
    expect(await deleteRecording(KEY)).toMatchObject({ ok: false });
    faults.unlink = async () => {};
    expect(await deleteRecording(KEY)).toMatchObject({ ok: false });
    expect(await hasRecording(KEY)).toEqual({ ok: true, exists: true });
  });

  it("treats a missing cache directory as an outage, never as a missing recording", async () => {
    await fs.rm(path.join(root, "tts"), { recursive: true });
    for (const result of [
      await hasRecording(KEY),
      await readRecording(KEY),
      await writeRecording(KEY, bytes("mp3")),
      await deleteRecording(KEY),
    ]) {
      expect(result).toMatchObject({ ok: false, reason: "unavailable" });
    }
    expect(await fs.readdir(root)).not.toContain("tts");
    // Images do not depend on the audio cache.
    expect(await verifyImageRoot()).toEqual({ ok: true, root });
  });

  it("refuses links, foreign entries, empty or oversized files and malformed keys", async () => {
    const file = path.join(root, "tts", `${KEY}.mp3`);
    const refused = async () => {
      expect(await hasRecording(KEY)).toMatchObject({ ok: false, reason: "error" });
      expect(await readRecording(KEY)).toMatchObject({ ok: false, reason: "error" });
      await fs.rm(file, { recursive: true });
    };
    await fs.symlink(path.join(root, ".novedu-files-root"), file);
    await refused();
    await fs.mkdir(file);
    await refused();
    await fs.writeFile(file, "");
    await refused();
    await fs.writeFile(file, new Uint8Array(MAX_RECORDING_BYTES + 1));
    await refused();
    expect(await readRecording("../images/x")).toMatchObject({ ok: false, reason: "error" });
  });

  it("survives another provisioning run", async () => {
    await writeRecording(KEY, bytes("mp3"));
    await initImageRoot(root);
    expect(await readRecording(KEY)).toEqual({ ok: true, audio: bytes("mp3") });
  });
});
