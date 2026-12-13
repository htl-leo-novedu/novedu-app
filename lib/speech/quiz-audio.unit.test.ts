import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseQuiz, type Quiz } from "@/lib/quiz-yaml";
import { setupTestDb } from "@/tests/test-db";
import { initImageRoot } from "../../scripts/lib/image-root.mjs";

vi.mock("@/lib/telemetry", () => ({ recordError: vi.fn() }));
// The real fake Speech, counted: its calls stand for paid requests.
const spoken = vi.hoisted(() => vi.fn());
vi.mock("@/lib/speech/fake", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/speech/fake")>();
  return {
    fakeSynthesize: (input: Parameters<typeof actual.fakeSynthesize>[0]) => {
      spoken(input.segments.map((s) => s.text).join(" "));
      return actual.fakeSynthesize(input);
    },
  };
});

const { audioQuestions, deleteAudio, generateAudio, loadAudio } = await import(
  "@/lib/speech/quiz-audio"
);

const db = setupTestDb();
let root: string;

const question = (id: string, text: string, modes = "[listen]", evaluation = "Rubric") => `
  - id: ${id}
    question: Question ${id}?
    evaluation: ${evaluation}
    comprehension: { modes: ${modes}, language: de-DE, voice: de-DE-Mia, text: "${text}" }`;

function quiz(...questions: string[]): Quiz {
  const parsed = parseQuiz(`
id: q
name: Q
llm: { model: m }
questions:
  - { id: plain, question: Plain?, evaluation: Rubric }
  - id: reading
    question: Reading?
    evaluation: Rubric
    comprehension: { modes: [read], language: de-DE, text: Only text }${questions.join("")}`);
  if (!parsed.ok) throw new Error(parsed.message);
  return parsed.quiz;
}

const states = async (q: Quiz) => {
  const result = await audioQuestions(q);
  return result.ok ? Object.fromEntries(result.questions.map((r) => [r.question, r.status])) : null;
};
const usage = () =>
  db.query("SELECT code, module, tts_characters, input_tokens_new FROM novedu_usage_by_code");
const billed = async () => Number((await usage())[0]?.tts_characters ?? 0);

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "novedu-tts-"));
  await initImageRoot(root);
  vi.stubEnv("IMAGE_STORAGE_ROOT", root);
  vi.stubEnv("NOVEDU_TTS_MODEL", "MAI-Voice-2.1");
  for (const name of ["ENDPOINT", "CREDENTIAL", "TENANT_ID", "CLIENT_ID", "CLIENT_SECRET"]) {
    vi.stubEnv(`NOVEDU_TTS_${name}`, "");
  }
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe("generateAudio", () => {
  it("generates, stores and meters once, then reuses the recording", async () => {
    const q = quiz(question("a", "Hallo"), question("b", "Servus"));
    expect(await states(q)).toEqual({ a: "missing", b: "missing" });

    expect(await generateAudio(q, "a")).toEqual({ status: "generated", characters: 5 });
    expect(await states(q)).toEqual({ a: "cached", b: "missing" });
    expect(await generateAudio(q, "a")).toEqual({ status: "cached", characters: 0 });
    expect(await loadAudio(q, "a")).toMatchObject({ status: "ready" });

    expect(spoken.mock.calls).toEqual([["Hallo"]]);
    expect(await usage()).toEqual([
      { code: "tts", module: "tts", tts_characters: "5", input_tokens_new: "0" },
    ]);
    expect(await db.query("SELECT * FROM novedu_usage_by_user")).toEqual([]);
  });

  it("shares a recording between questions and quizzes, whatever their rubric", async () => {
    const first = quiz(question("a", "Hallo"), question("b", "Hallo", "[both, read]"));
    await generateAudio(first, "a");
    expect(await generateAudio(first, "b")).toEqual({ status: "cached", characters: 0 });
    expect(await states(quiz(question("z", "Hallo", "[listen]", "Other rubric")))).toEqual({
      z: "cached",
    });
    expect(await states(quiz(question("a", "Hallo!")))).toEqual({ a: "missing" });
  });

  it("meters both syntheses when two teachers generate at the same time", async () => {
    const q = quiz(question("a", "Hallo"));
    const results = await Promise.all([generateAudio(q, "a"), generateAudio(q, "a")]);
    expect(results.map((r) => r.status)).toEqual(["generated", "generated"]);
    expect(await billed()).toBe(10);
    expect(await readdir(path.join(root, "tts"))).toHaveLength(1);
  });

  it("neither stores nor meters a failed synthesis", async () => {
    const q = quiz(question("a", "FAKE-SPEECH-FAIL-ONCE generate"));
    expect(await generateAudio(q, "a")).toMatchObject({ status: "failed", reason: "speech" });
    expect(await usage()).toEqual([]);
    expect(await states(q)).toEqual({ a: "missing" });
    expect(await generateAudio(q, "a")).toMatchObject({ status: "generated" });
  });

  it("meters a synthesis whose file could not be written", async () => {
    const q = quiz(question("a", "Hallo"));
    spoken.mockImplementationOnce(async () => {
      await rm(path.join(root, "tts"), { recursive: true });
    });
    expect(await generateAudio(q, "a")).toMatchObject({ status: "failed", reason: "storage" });
    expect(await billed()).toBe(5);
  });

  it("never synthesizes when the storage is away", async () => {
    await rm(path.join(root, "tts"), { recursive: true });
    const q = quiz(question("a", "Hallo"));
    expect(await generateAudio(q, "a")).toMatchObject({ status: "failed", reason: "storage" });
    expect(await audioQuestions(q)).toMatchObject({ ok: false });
    expect(await loadAudio(q, "a")).toMatchObject({ status: "error" });
    expect(spoken).not.toHaveBeenCalled();
  });

  it.each(["plain", "reading", "unknown"])("refuses the question %s", async (id) => {
    const q = quiz(question("a", "Hallo"));
    expect(await generateAudio(q, id)).toMatchObject({ status: "failed", reason: "no-audio" });
    expect(await loadAudio(q, id)).toMatchObject({ status: "error" });
    expect(await deleteAudio(q, id)).toMatchObject({ ok: false });
    expect(spoken).not.toHaveBeenCalled();
  });

  it.each(["", "Another-Model"])(
    "with the model setting %j plays stored audio but generates nothing",
    async (model) => {
      const q = quiz(question("a", "Hallo"), question("b", "Servus"));
      await generateAudio(q, "a");
      vi.stubEnv("NOVEDU_TTS_MODEL", model);

      expect(await states(q)).toEqual({ a: "cached", b: "missing" });
      expect(await loadAudio(q, "a")).toMatchObject({ status: "ready" });
      expect(await generateAudio(q, "a")).toEqual({ status: "cached", characters: 0 });
      expect(await generateAudio(q, "b")).toMatchObject({ status: "failed", reason: "disabled" });
      expect(spoken).toHaveBeenCalledTimes(1);
      expect(await billed()).toBe(5);
    },
  );
});

describe("loadAudio", () => {
  it("reports a missing recording without generating or metering", async () => {
    expect(await loadAudio(quiz(question("a", "Hallo")), "a")).toEqual({ status: "missing" });
    expect(spoken).not.toHaveBeenCalled();
    expect(await usage()).toEqual([]);
  });
});

describe("deleteAudio", () => {
  it("removes the recording for every quiz sharing it, and a new one is billed again", async () => {
    const mine = quiz(question("a", "Hallo"));
    const colleague = quiz(question("b", "Hallo"));
    await generateAudio(mine, "a");
    expect(await deleteAudio(colleague, "b")).toEqual({ ok: true });
    expect(await states(mine)).toEqual({ a: "missing" });
    expect(await billed()).toBe(5);
    await generateAudio(mine, "a");
    expect(await billed()).toBe(10);
  });

  it("reports a failure and keeps the recording", async () => {
    const q = quiz(question("a", "Hallo"));
    await generateAudio(q, "a");
    const [file] = await readdir(path.join(root, "tts"));
    await rm(path.join(root, ".novedu-files-root"));
    expect(await deleteAudio(q, "a")).toMatchObject({ ok: false });
    await writeFile(path.join(root, ".novedu-files-root"), "novedu-files-v1\n");
    expect(await readdir(path.join(root, "tts"))).toEqual([file]);
  });
});
