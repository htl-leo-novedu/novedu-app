import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { liveMedia, mediaEnabled, retryMedia } from "@/lib/media-generation";
import {
  deleteMedia,
  finishAttempt,
  isCurrent,
  latestMedia,
  listMedia,
  loadMedia,
  markFailed,
  startAttempt,
} from "@/lib/media-store";
import { mediaInput } from "@/lib/tutor-tools/media";
import { recordMediaSynthesis, recordSpeechSynthesis } from "@/lib/usage-store";
import { setupTestDb } from "@/tests/test-db";
import { initImageRoot } from "../scripts/lib/image-root.mjs";

vi.mock("@/lib/telemetry", () => ({ recordError: vi.fn() }));
const db = setupTestDb();
let root: string;
const input = mediaInput.parse({
  title: "Sort",
  language: "en-US",
  turns: [
    { speaker: "A", text: "Hello" },
    { speaker: "B", text: "世界" },
  ],
});
const list = async (owner = "alice") =>
  (await listMedia(owner, "", { page: 1, pageSize: 20 }))?.rows;
const recording = (characters: number) => ({
  title: "Lesson",
  characters,
  script: {
    language: "en-US",
    segments: [{ voice: "en-US-Harper:MAI-Voice-2.1", text: "a".repeat(characters) }],
  },
});
async function begin(chars = 3000, owner = "alice") {
  const row = await startAttempt(owner, recording(chars), 10000);
  if (typeof row === "string") throw new Error(row);
  return row;
}
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "media-"));
  await initImageRoot(root);
  vi.stubEnv("IMAGE_STORAGE_ROOT", root);
  vi.stubEnv("NOVEDU_MEDIA_STAGE_MONTHLY_CHARACTER_LIMIT", "10000");
  vi.stubEnv("NOVEDU_TTS_MODEL", "MAI-Voice-2.1");
  for (const name of ["ENDPOINT", "CREDENTIAL", "TENANT_ID", "CLIENT_ID", "CLIENT_SECRET"])
    vi.stubEnv(`NOVEDU_TTS_${name}`, "");
  await db.query(
    "INSERT INTO novedu_user (id,name,email,created_at,updated_at) VALUES ('alice','Alice','a@test',now(),now()), ('bob','Bob','b@test',now(),now())",
  );
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(root, { recursive: true, force: true });
});

it("limits a live run to one attempt and keeps retrieval, deletion and usage private", async () => {
  const create = liveMedia("alice");
  const [first, second] = await Promise.all([create(input), create(input)]);
  expect(first.ok).toBe(true);
  expect(second.ok).toBe(false);
  await vi.waitFor(async () => expect(await latestMedia("alice")).toHaveLength(1));
  const [row] = (await list()) ?? [];
  if (!row) throw new Error("Missing row");
  expect(row.script.segments[1]?.voice).toBe("en-US-Grant:MAI-Voice-2.1");
  expect(await list("bob")).toEqual([]);
  expect(await latestMedia("bob")).toEqual([]);
  expect(await loadMedia("bob", row.id)).toBeNull();
  expect(await deleteMedia("bob", [row.id])).toBe(0);
  vi.stubEnv("NOVEDU_MEDIA_STAGE_MONTHLY_CHARACTER_LIMIT", "0");
  expect(mediaEnabled()).toBe(false);
  expect((await liveMedia("alice")(input)).ok).toBe(false);
  expect(await loadMedia("alice", row.id)).toBeInstanceOf(Uint8Array);
  expect(await deleteMedia("alice", [row.id])).toBe(1);
  expect(await list()).toEqual([]);
  expect(await latestMedia("alice")).toEqual([]);
  expect(await db.query("SELECT user_id,tts_characters FROM novedu_usage_by_user")).toEqual([
    { user_id: "alice", tts_characters: "9" },
  ]);
  expect(await db.query("SELECT code,module,tts_characters FROM novedu_usage_by_code")).toEqual([
    { code: "media-tts", module: "media-tts", tts_characters: "9" },
  ]);
});

it("shows only the last five completed entries and searches and pages the owner’s scripts by title", async () => {
  for (let i = 1; i <= 6; i++) {
    const job = await startAttempt("alice", { ...recording(10), title: `Review ${i}` }, 10000);
    if (typeof job === "string") throw new Error(job);
    await finishAttempt(job, async () => {});
    await db.query("UPDATE novedu_student_media SET ready_at=$1 WHERE id=$2", [
      new Date(2026, 1, i),
      job.id,
    ]);
  }
  await begin(10);
  expect((await latestMedia("alice"))?.map((r) => r.title)).toEqual([
    "Review 6",
    "Review 5",
    "Review 4",
    "Review 3",
    "Review 2",
  ]);
  const page = await listMedia(
    "alice",
    "review",
    { page: 2, pageSize: 2 },
    { key: "title", dir: "asc" },
  );
  expect(page?.total).toBe(6);
  expect(page?.rows.map((r) => r.title)).toEqual(["Review 3", "Review 4"]);
});

it("counts another student's pending work for both new jobs and retries", async () => {
  const job = await begin(2000);
  await markFailed(job, "speech");
  await recordMediaSynthesis("bob", 6000);
  await begin(3000, "bob");
  expect(await startAttempt("alice", recording(2000), 10000)).toMatch(/monthly/);
  expect(await startAttempt("alice", job.id, 10000)).toMatch(/monthly/);
  expect((await retryMedia("bob", job.id)).ok).toBe(false);
});

it("expires both slots at ten minutes and a late completion cannot publish over a retry", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const first = await begin(5000);
  const second = await begin(5000);
  const issue = () => startAttempt("alice", recording(1), 10000);
  vi.setSystemTime(new Date(first.startedAt.getTime() + 599999));
  expect(await issue()).toMatch(/Two podcasts/);
  expect(await deleteMedia("alice", [first.id])).toBe(0);
  vi.setSystemTime(new Date(second.startedAt.getTime() + 600000));
  expect((await list())?.map((r) => [r.state, r.interrupted])).toEqual([
    ["failed", true],
    ["failed", true],
  ]);
  expect(await isCurrent(first)).toBe(false);
  const retry = await startAttempt("alice", first.id, 5000);
  if (typeof retry === "string") throw new Error(retry);
  expect(retry.retries).toBe(1);
  expect(await deleteMedia("alice", [second.id])).toBe(1);
  const publish = vi.fn(async () => {});
  await finishAttempt(first, publish);
  await finishAttempt(second, publish);
  await markFailed(first, "storage");
  expect(publish).not.toHaveBeenCalled();
  expect(await isCurrent(retry)).toBe(true);
  await finishAttempt(retry, publish);
  expect(publish).toHaveBeenCalledTimes(1);
});

it("allows only three manual retries and cascades user removal", async () => {
  let job = await begin();
  for (let i = 1; i <= 3; i++) {
    await markFailed(job, "speech");
    const retry = await startAttempt("alice", job.id, 10000);
    if (typeof retry === "string") throw new Error(retry);
    expect(retry.retries).toBe(i);
    expect(retry.failure).toBeNull();
    job = retry;
    expect(await startAttempt("alice", job.id, 10000)).toMatch(/cannot/);
  }
  await markFailed(job, "speech");
  expect(await startAttempt("alice", job.id, 10000)).toMatch(/cannot/);
  await db.query("DELETE FROM novedu_user WHERE id='alice'");
  expect(await list()).toEqual([]);
});

it("uses the last 168 hourly buckets and Vienna month, excluding quiz audio", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-11-30T22:59:00Z"));
  await recordSpeechSynthesis({ characters: 10000 });
  await recordMediaSynthesis("alice", 9000);
  vi.setSystemTime(new Date("2026-11-30T23:00:00Z"));
  await begin(2500, "bob");
  expect(await startAttempt("alice", recording(2000), 10000)).toMatch(/weekly/);
  vi.setSystemTime(new Date("2026-12-07T22:00:00Z"));
  await begin(5000);
});
