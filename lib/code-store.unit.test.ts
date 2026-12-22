import { assert, beforeEach, describe, expect, it, vi } from "vitest";
import { seedCode, seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

// Candidate codes come from `randomInt`; a test can script them to collide.
const random = vi.hoisted(() => ({ scripted: [] as number[] }));
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  return {
    ...actual,
    randomInt: (max: number) => random.scripted.shift() ?? actual.randomInt(max),
  };
});

import {
  CODE_PATTERN,
  type CodeEntry,
  checkCode,
  createCode,
  effectiveLlm,
  generateCode,
  getCode,
  listCodeOwners,
  listCodes,
  listCodesUsingFiles,
  MAX_FILE_URL_LENGTH,
  MAX_LLM_MODEL_LENGTH,
  MAX_NOTE_LENGTH,
  updateCode,
  validateCodeRequest,
} from "@/lib/code-store";

const db = setupTestDb();

const NOW = new Date("2026-06-10T12:00:00Z");

function entry(overrides: Partial<CodeEntry> = {}): CodeEntry {
  return {
    code: "a1b2c3d4e5",
    module: "tutor",
    createdBy: "teacher-sub-1",
    fileUrl: "https://example.com/tutor.yaml",
    validFrom: new Date("2026-06-10T10:00:00Z"),
    validUntil: new Date("2026-06-10T14:00:00Z"),
    note: "",
    origin: null,
    anonymous: true,
    llm: null,
    moodle: false,
    createdAt: new Date("2026-06-09T09:00:00Z"),
    ...overrides,
  };
}

/** Stores `e` as its row: the override flattened into the three nullable columns. */
async function store(e: CodeEntry, columns: Record<string, unknown> = {}) {
  const { llm, moodle, ...rest } = e;
  await seedCode({
    ...rest,
    moodleEnabled: moodle,
    llmProvider: llm?.provider ?? null,
    llmModel: llm?.model ?? null,
    llmReasoning: llm?.reasoning ?? null,
    ...columns,
  });
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  random.scripted = [];
});

describe("listCodesUsingFiles", () => {
  const URL_A = "https://app.test/api/files/fractions";

  it("finds every teacher's codes of the files, whatever query or fragment the URL has", async () => {
    await seedUser("teacher-sub-1", { name: "Ada Lovelace" });
    await store(entry({ code: "exact", note: "1", fileUrl: URL_A }));
    await store(entry({ code: "query", note: "2", fileUrl: `${URL_A}?v=2#top`, createdBy: "t2" }));
    await store(entry({ code: "longer-name", fileUrl: `${URL_A}-2` }));
    await store(entry({ code: "elsewhere", fileUrl: "https://other.test/api/files/fractions" }));
    await expect(
      listCodesUsingFiles([URL_A, "https://app.test/api/files/unused"]),
    ).resolves.toEqual([
      { code: "exact", note: "1", owner: "Ada Lovelace" },
      { code: "query", note: "2", owner: "t2" },
    ]);
    await expect(listCodesUsingFiles([])).resolves.toEqual([]);
  });

  it("is undefined on a database error", async () => {
    await db.query("ALTER TABLE novedu_codes RENAME TO gone");
    await expect(listCodesUsingFiles([URL_A])).resolves.toBeUndefined();
    await db.query("ALTER TABLE gone RENAME TO novedu_codes");
  });
});

describe("generateCode", () => {
  it("produces 10 lowercase letters/digits (a subset of CODE_PATTERN)", () => {
    for (let i = 0; i < 20; i++) {
      const code = generateCode();
      expect(code).toMatch(/^[a-z0-9]{10}$/);
      expect(code).toMatch(CODE_PATTERN);
    }
  });
});

describe("CODE_PATTERN", () => {
  it("admits memorable codes (hyphens, varied length) but rejects junk", () => {
    expect("bio101").toMatch(CODE_PATTERN);
    expect("a-b-c").toMatch(CODE_PATTERN);
    expect("UPPER").not.toMatch(CODE_PATTERN);
    expect("has space").not.toMatch(CODE_PATTERN);
    expect("x".repeat(33)).not.toMatch(CODE_PATTERN);
  });
});

describe("validateCodeRequest", () => {
  const valid = {
    file: "https://example.com/tutor.yaml",
    start: "1700000000",
    end: "1700003600",
    note: "  My class  ",
    llmProvider: "",
    llmModel: "",
    llmReasoning: "",
  };

  it("accepts a valid request, normalizing the URL and trimming the note", () => {
    const result = validateCodeRequest(valid);
    assert(result.ok);
    expect(result.payload.fileUrl).toBe("https://example.com/tutor.yaml");
    expect(result.payload.validFrom).toEqual(new Date(1_700_000_000 * 1000));
    expect(result.payload.validUntil).toEqual(new Date(1_700_003_600 * 1000));
    expect(result.payload.note).toBe("My class");
  });

  it("normalizes the file URL to URL.href (e.g. percent-encoding)", () => {
    const result = validateCodeRequest({ ...valid, file: " https://example.com/tütor.yaml " });
    expect(result).toMatchObject({
      ok: true,
      payload: { fileUrl: "https://example.com/t%C3%BCtor.yaml" },
    });
  });

  it("treats a missing note as empty", () => {
    const result = validateCodeRequest({ ...valid, note: null });
    expect(result).toMatchObject({ ok: true, payload: { note: "" } });
  });

  it("rejects an over-long file URL (the column is unbounded text; this is the cap)", () => {
    const file = `https://example.com/${"a".repeat(MAX_FILE_URL_LENGTH)}`;
    const result = validateCodeRequest({ ...valid, file });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("2048") });
  });

  it("rejects an over-long note", () => {
    const result = validateCodeRequest({ ...valid, note: "x".repeat(MAX_NOTE_LENGTH + 1) });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("200") });
  });

  it.each(["not a url", "ftp://example.com/t.yaml", "", undefined])(
    "rejects file input %j",
    (file) => {
      expect(validateCodeRequest({ ...valid, file }).ok).toBe(false);
    },
  );

  it("rejects a supplied timestamp that is non-numeric", () => {
    expect(validateCodeRequest({ ...valid, start: "12abc" }).ok).toBe(false);
    expect(validateCodeRequest({ ...valid, end: "12abc" }).ok).toBe(false);
  });

  it("rejects a window that ends before (or at) its start", () => {
    const result = validateCodeRequest({ ...valid, end: valid.start });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/after its start/) });
  });

  it("accepts a blank start as an open (null) lower bound", () => {
    const result = validateCodeRequest({ ...valid, start: "" });
    assert(result.ok);
    expect(result.payload.validFrom).toBeNull();
    expect(result.payload.validUntil).toEqual(new Date(1_700_003_600 * 1000));
  });

  it("accepts a blank end as an open (null) upper bound", () => {
    const result = validateCodeRequest({ ...valid, end: "" });
    assert(result.ok);
    expect(result.payload.validFrom).toEqual(new Date(1_700_000_000 * 1000));
    expect(result.payload.validUntil).toBeNull();
  });

  it("accepts both bounds blank as an always-valid (null/null) window", () => {
    const result = validateCodeRequest({ ...valid, start: "", end: "" });
    assert(result.ok);
    expect(result.payload.validFrom).toBeNull();
    expect(result.payload.validUntil).toBeNull();
  });

  it("treats blank LLM override fields as no override", () => {
    const result = validateCodeRequest(valid);
    assert(result.ok);
    expect(result.payload.llm).toBeNull();
  });

  it("accepts a full LLM override pair, trimmed", () => {
    const result = validateCodeRequest({
      ...valid,
      llmProvider: " Azure Foundry ",
      llmModel: " gpt-6-luna ",
    });
    assert(result.ok);
    expect(result.payload.llm).toEqual({ provider: "Azure Foundry", model: "gpt-6-luna" });
  });

  it("accepts an OpenRouter override pair", () => {
    const result = validateCodeRequest({
      ...valid,
      llmProvider: "OpenRouter",
      llmModel: "z-ai/glm-5.3-flash",
    });
    assert(result.ok);
    expect(result.payload.llm).toEqual({ provider: "OpenRouter", model: "z-ai/glm-5.3-flash" });
  });

  it("rejects an unknown override provider, naming the valid ones", () => {
    const result = validateCodeRequest({ ...valid, llmProvider: "OpenAI", llmModel: "gpt-4o" });
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/OpenRouter.*Azure Foundry.*SCCH/),
    });
  });

  it("rejects a half-filled pair (both-or-nothing)", () => {
    expect(validateCodeRequest({ ...valid, llmProvider: "SCCH" }).ok).toBe(false);
    expect(validateCodeRequest({ ...valid, llmModel: "gpt-6-luna" }).ok).toBe(false);
  });

  it("rejects an over-long override model", () => {
    const result = validateCodeRequest({
      ...valid,
      llmProvider: "SCCH",
      llmModel: "x".repeat(MAX_LLM_MODEL_LENGTH + 1),
    });
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining("256") });
  });

  it("carries a reasoning level alongside the pair, trimmed", () => {
    const result = validateCodeRequest({
      ...valid,
      llmProvider: "Azure Foundry",
      llmModel: "gpt-5.6-terra",
      llmReasoning: " high ",
    });
    assert(result.ok);
    expect(result.payload.llm).toEqual({
      provider: "Azure Foundry",
      model: "gpt-5.6-terra",
      reasoning: "high",
    });
  });

  it("omits a blank reasoning level from an otherwise full override", () => {
    const result = validateCodeRequest({ ...valid, llmProvider: "SCCH", llmModel: "gemma" });
    assert(result.ok);
    expect(result.payload.llm).toEqual({ provider: "SCCH", model: "gemma" });
  });

  it("rejects a reasoning level without the override pair", () => {
    const result = validateCodeRequest({ ...valid, llmReasoning: "high" });
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/provider and a model override/),
    });
  });

  it("rejects an unknown reasoning level, naming the levels", () => {
    const result = validateCodeRequest({
      ...valid,
      llmProvider: "SCCH",
      llmModel: "gemma",
      llmReasoning: "turbo",
    });
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/minimal.*low.*medium.*high.*xhigh/),
    });
  });
});

describe("effectiveLlm", () => {
  const activityLlm = { provider: "SCCH" as const, model: "yaml-model" };

  it("returns the activity YAML's llm when the code has no override", () => {
    expect(effectiveLlm(entry(), activityLlm)).toEqual(activityLlm);
  });

  it("returns the code's override pair wholesale when set", () => {
    const withOverride = entry({ llm: { provider: "Azure Foundry", model: "gpt-6-luna" } });
    expect(effectiveLlm(withOverride, activityLlm)).toEqual({
      provider: "Azure Foundry",
      model: "gpt-6-luna",
    });
  });

  it("carries the activity YAML's reasoning level when the code has no override", () => {
    expect(effectiveLlm(entry(), { ...activityLlm, reasoning: "medium" })).toEqual({
      ...activityLlm,
      reasoning: "medium",
    });
  });

  it("carries the override's own reasoning level when it has one", () => {
    const withOverride = entry({
      llm: { provider: "Azure Foundry", model: "gpt-5.6-terra", reasoning: "high" },
    });
    expect(effectiveLlm(withOverride, { ...activityLlm, reasoning: "medium" })).toEqual({
      provider: "Azure Foundry",
      model: "gpt-5.6-terra",
      reasoning: "high",
    });
  });

  // WHOLESALE: the override replaces the whole llm block, so a code that pins
  // only provider+model runs with NO reasoning effort — the YAML's level does
  // not leak through onto a different model.
  it("suppresses the activity YAML's reasoning level when the override has none", () => {
    const withOverride = entry({ llm: { provider: "SCCH", model: "gemma" } });
    expect(effectiveLlm(withOverride, { ...activityLlm, reasoning: "medium" })).toEqual({
      provider: "SCCH",
      model: "gemma",
    });
  });
});

describe("validateCodeRequest: the Moodle switch", () => {
  const valid = {
    file: "https://example.com/quiz.yaml",
    start: "",
    end: "",
    note: "",
    llmProvider: "",
    llmModel: "",
    llmReasoning: "",
  };
  const moodleOf = (input: Partial<Parameters<typeof validateCodeRequest>[0]>) => {
    const result = validateCodeRequest({ ...valid, ...input });
    return result.ok ? result.payload.moodle : result.message;
  };

  it("is off when absent, blank or false", () => {
    expect(moodleOf({ module: "quiz" })).toBe(false);
    expect(moodleOf({ module: "quiz", moodle: "" })).toBe(false);
    expect(moodleOf({ module: "quiz", moodle: false })).toBe(false);
    expect(moodleOf({ module: "tutor", moodle: false })).toBe(false);
  });

  it("is on for a quiz from a checkbox or a boolean", () => {
    expect(moodleOf({ module: "quiz", moodle: "on" })).toBe(true);
    expect(moodleOf({ module: "quiz", moodle: true })).toBe(true);
  });

  it("refuses it for any other module", () => {
    for (const module of ["tutor", "writing", "coding", undefined]) {
      expect(moodleOf({ module, moodle: true })).toBe(
        "Only quiz codes can hand in results to Moodle.",
      );
    }
  });

  it("refuses a value that is not a switch", () => {
    expect(moodleOf({ module: "quiz", moodle: 1 })).toBe(
      "The Moodle switch must be true or false.",
    );
  });
});

describe("createCode", () => {
  const data = {
    module: "quiz" as const,
    fileUrl: "https://example.com/quiz.yaml",
    validFrom: new Date("2026-06-10T10:00:00Z"),
    validUntil: new Date("2026-06-10T14:00:00Z"),
    note: "My class",
    origin: "http://localhost:3000",
    anonymous: false,
    llm: null,
    moodle: true,
  };

  it("stores the code under the creating teacher, the anonymity flag frozen", async () => {
    const result = await createCode("teacher-sub-1", data);
    assert(result.stored);
    expect(result.code).toMatch(/^[a-z0-9]{10}$/);
    await expect(getCode(result.code)).resolves.toEqual({
      ...data,
      code: result.code,
      createdBy: "teacher-sub-1",
      createdAt: expect.any(Date),
    });
  });

  it("round-trips an LLM override with and without a reasoning level", async () => {
    for (const llm of [
      { provider: "Azure Foundry" as const, model: "gpt-6-luna" },
      { provider: "Azure Foundry" as const, model: "gpt-5.6-terra", reasoning: "high" as const },
    ]) {
      const result = await createCode("teacher-sub-1", { ...data, llm });
      assert(result.stored);
      expect((await getCode(result.code))?.llm).toEqual(llm);
    }
  });

  it("retries with a fresh code when the candidate is taken, and gives up after ten", async () => {
    await store(entry({ code: "aaaaaaaaaa" }));
    // The first candidate collides; the second is free.
    random.scripted = [...Array(10).fill(0), ...Array(10).fill(1)];
    await expect(createCode("teacher-sub-1", data)).resolves.toEqual({
      stored: true,
      code: "bbbbbbbbbb",
    });
    random.scripted = Array(100).fill(0);
    await expect(createCode("teacher-sub-1", data)).resolves.toEqual({ stored: false });
  });

  it("is { stored: false } on a database failure", async () => {
    db.breakConnection();
    await expect(createCode("teacher-sub-1", data)).resolves.toEqual({ stored: false });
  });
});

describe("checkCode", () => {
  it("rejects malformed and unknown codes", async () => {
    db.breakConnection();
    await expect(checkCode("NOT VALID", NOW)).resolves.toEqual({
      ok: false,
      reason: "unknown-code",
    });
    await db.restoreConnection();
    await expect(checkCode("zzzzzzzzzz", NOW)).resolves.toEqual({
      ok: false,
      reason: "unknown-code",
    });
  });

  it("judges the window with inclusive bounds; a null bound is open", async () => {
    await store(entry());
    await store(entry({ code: "open-start", validFrom: null }));
    await store(entry({ code: "open-end", validUntil: null }));
    await store(entry({ code: "always", validFrom: null, validUntil: null }));
    const at = (iso: string) => new Date(iso);

    await expect(checkCode("a1b2c3d4e5", at("2026-06-10T10:00:00Z"))).resolves.toEqual({
      ok: true,
      entry: entry(),
    });
    await expect(checkCode("a1b2c3d4e5", at("2026-06-10T14:00:00Z"))).resolves.toMatchObject({
      ok: true,
    });
    await expect(checkCode("a1b2c3d4e5", at("2026-06-10T09:59:59Z"))).resolves.toEqual({
      ok: false,
      reason: "not-started",
      validFrom: entry().validFrom,
    });
    await expect(checkCode("a1b2c3d4e5", at("2026-06-10T14:00:01Z"))).resolves.toEqual({
      ok: false,
      reason: "expired",
      validUntil: entry().validUntil,
    });
    await expect(checkCode("open-start", at("2000-01-01T00:00:00Z"))).resolves.toMatchObject({
      ok: true,
    });
    await expect(checkCode("open-end", at("2100-01-01T00:00:00Z"))).resolves.toMatchObject({
      ok: true,
    });
    await expect(checkCode("always", NOW)).resolves.toMatchObject({ ok: true });
  });

  it("is lookup-failed, never a throw, when the database is down", async () => {
    db.breakConnection();
    await expect(checkCode("a1b2c3d4e5", NOW)).resolves.toEqual({
      ok: false,
      reason: "lookup-failed",
    });
  });
});

describe("getCode", () => {
  it("returns any teacher's code; the Moodle switch only ever on a quiz", async () => {
    await store(entry({ module: "quiz", moodle: true }));
    await store(entry({ code: "tutor00001", createdBy: "someone-else" }), { moodleEnabled: true });
    await expect(getCode("a1b2c3d4e5")).resolves.toMatchObject({ module: "quiz", moodle: true });
    await expect(getCode("tutor00001")).resolves.toMatchObject({
      createdBy: "someone-else",
      moodle: false,
    });
  });

  it("is null for an unknown or malformed code, undefined on a failure", async () => {
    await expect(getCode("zzzzzzzzzz")).resolves.toBeNull();
    db.breakConnection();
    await expect(getCode("NOT VALID")).resolves.toBeNull();
    await expect(getCode("a1b2c3d4e5")).resolves.toBeUndefined();
  });
});

describe("a stored row the app cannot read", () => {
  // A module written before its registry entry exists, or a corrupt row: the
  // store treats the code as absent, so nothing indexes the module registry
  // with an unknown key.
  it("an unknown module is no code for checkCode, getCode and the list", async () => {
    await store(entry({ code: "future0001" }), { module: "future-module" });
    await store(entry());
    await expect(checkCode("future0001", NOW)).resolves.toEqual({
      ok: false,
      reason: "unknown-code",
    });
    await expect(getCode("future0001")).resolves.toBeNull();
    const list = await listCodes({ paging: { page: 1, pageSize: 10 } });
    expect(list?.rows.map((r) => r.code)).toEqual(["a1b2c3d4e5"]);
    // The COUNT agrees with the rows.
    expect(list?.total).toBe(1);
  });

  it("keeps the override pair but drops an invalid stored reasoning level", async () => {
    const stored = entry({ llm: { provider: "SCCH", model: "gemma" } });
    await store(stored, { llmReasoning: "turbo" });
    await expect(getCode("a1b2c3d4e5")).resolves.toEqual(stored);
    expect(console.error).toHaveBeenCalled();
  });

  it.each([
    { llmProvider: "SCCH", llmModel: null },
    { llmProvider: null, llmModel: "gpt-6-luna" },
    { llmProvider: "OpenAI", llmModel: "gpt-4o" },
  ])("treats a corrupt stored pair %j as no override", async (columns) => {
    await store(entry(), columns);
    await expect(getCode("a1b2c3d4e5")).resolves.toEqual(entry());
    expect(console.error).toHaveBeenCalled();
  });
});

describe("listCodes", () => {
  /** Codes created a minute apart, the last one newest. */
  async function seedList() {
    await seedUser("t1", { name: "Ada" });
    const rows: [string, Partial<CodeEntry>, Record<string, unknown>?][] = [
      [
        "up-tutor",
        {
          createdBy: "t1",
          validFrom: new Date("2026-07-01T00:00:00Z"),
          validUntil: null,
          note: "Biology 100%",
        },
      ],
      [
        "old-quiz",
        {
          module: "quiz",
          createdBy: "t2",
          validFrom: null,
          validUntil: new Date("2026-06-01T00:00:00Z"),
        },
      ],
      [
        "now-write",
        { module: "writing", createdBy: "t1", validFrom: null, validUntil: null },
        { llmProvider: "SCCH", llmModel: "b-model" },
      ],
      [
        "now-code",
        { module: "coding", createdBy: "t2", validUntil: NOW, note: "snake_case" },
        { llmProvider: "OpenAI", llmModel: "a-model" },
      ],
    ];
    for (const [i, [code, e, columns]] of rows.entries())
      await store(entry({ code, createdAt: new Date(Date.UTC(2026, 5, 1, 8, i)), ...e }), columns);
  }
  const codes = async (opts: Parameters<typeof listCodes>[0]) =>
    (await listCodes(opts))?.rows.map((r) => r.code);

  it("lists newest first with the owner's name, null for an owner who never signed in", async () => {
    await seedList();
    const result = await listCodes();
    expect(result?.rows.map((r) => [r.code, r.ownerName])).toEqual([
      ["now-code", null],
      ["now-write", "Ada"],
      ["old-quiz", null],
      ["up-tutor", "Ada"],
    ]);
    expect(result?.total).toBe(4);
  });

  it("filters by a literal term over note and code, by owner and by activities", async () => {
    await seedList();
    expect(await codes({ search: "100%" })).toEqual(["up-tutor"]);
    expect(await codes({ search: "E_C" })).toEqual(["now-code"]);
    expect(await codes({ search: "quiz" })).toEqual(["old-quiz"]);
    expect(await codes({ createdBy: "t1" })).toEqual(["now-write", "up-tutor"]);
    expect(await codes({ module: "quiz" })).toEqual(["old-quiz"]);
    expect(await codes({ modules: ["writing", "coding"] })).toEqual(["now-code", "now-write"]);
    expect(await codes({ modules: [] })).toHaveLength(4);
  });

  it("filters by window status the way the badge reads it, bounds inclusive", async () => {
    await seedList();
    expect(await codes({ statuses: ["upcoming"], now: NOW })).toEqual(["up-tutor"]);
    expect(await codes({ statuses: ["expired"], now: NOW })).toEqual(["old-quiz"]);
    expect(await codes({ statuses: ["active"], now: NOW })).toEqual(["now-code", "now-write"]);
    expect(await codes({ statuses: ["active", "upcoming"], now: NOW })).toEqual([
      "now-code",
      "now-write",
      "up-tutor",
    ]);
    expect(await codes({ statuses: ["active", "upcoming", "expired"], now: NOW })).toHaveLength(4);
    // The filters reach the COUNT as well as the rows.
    const page = await listCodes({
      statuses: ["active"],
      now: NOW,
      paging: { page: 1, pageSize: 1 },
    });
    expect(page).toMatchObject({ total: 2, page: 1, pageSize: 1 });
  });

  it("pages and sorts in SQL; the override sort orders only usable pairs", async () => {
    await seedList();
    await expect(
      listCodes({ paging: { page: 2, pageSize: 3 }, sort: { key: "module", dir: "asc" } }),
    ).resolves.toMatchObject({ rows: [expect.objectContaining({ code: "now-write" })], total: 4 });
    // "OpenAI" is no provider: that row sorts with the codes without an override.
    expect(await codes({ sort: { key: "override", dir: "asc" } })).toEqual([
      "now-write",
      "now-code",
      "old-quiz",
      "up-tutor",
    ]);
    expect(await codes({ sort: { key: "owner", dir: "asc" } })).toEqual([
      "now-write",
      "up-tutor",
      "now-code",
      "old-quiz",
    ]);
  });

  it("offers each owner once; a failing list is undefined, failing owners empty", async () => {
    await seedList();
    await expect(listCodeOwners()).resolves.toEqual([
      { userId: "t1", label: "Ada" },
      { userId: "t2", label: "t2" },
    ]);
    db.breakConnection();
    await expect(listCodes()).resolves.toBeUndefined();
    await expect(listCodeOwners()).resolves.toEqual([]);
  });
});

describe("updateCode", () => {
  const data = {
    validFrom: new Date("2026-07-01T08:00:00Z"),
    validUntil: new Date("2026-07-01T10:00:00Z"),
    note: "edited",
    llm: { provider: "OpenRouter" as const, model: "m", reasoning: "low" as const },
    moodle: true,
  };

  it("changes only the window, note, override and Moodle switch", async () => {
    await store(entry({ module: "quiz", llm: { provider: "SCCH", model: "old" } }));
    await expect(updateCode("a1b2c3d4e5", data)).resolves.toEqual({ ok: true });
    await expect(getCode("a1b2c3d4e5")).resolves.toEqual(entry({ module: "quiz", ...data }));
    // A null override clears all three columns.
    await updateCode("a1b2c3d4e5", { ...data, llm: null });
    expect(
      await db.query("SELECT llm_provider, llm_model, llm_reasoning FROM novedu_codes"),
    ).toEqual([{ llm_provider: null, llm_model: null, llm_reasoning: null }]);
  });

  it("is not-found for a malformed or unknown code, error on a failure", async () => {
    await expect(updateCode("zzzzzzzzzz", data)).resolves.toEqual({
      ok: false,
      reason: "not-found",
    });
    db.breakConnection();
    await expect(updateCode("NOT VALID", data)).resolves.toEqual({
      ok: false,
      reason: "not-found",
    });
    await expect(updateCode("a1b2c3d4e5", data)).resolves.toEqual({ ok: false, reason: "error" });
  });
});
