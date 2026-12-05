import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runValidate } from "./validate";

// In-process, no network: drive the real validate handler (real loader + real
// file fetcher) over the synthetic fixtures under `test-fixtures/activities/`.
// Runs in CI. The broken file of each activity kind, with its error code, runs
// through the built binary in cli/test/validate.integration.test.ts.
const tutorsDir = fileURLToPath(
  new URL("../../../test-fixtures/activities/tutors/", import.meta.url),
);
const quizzesDir = fileURLToPath(
  new URL("../../../test-fixtures/activities/quizzes/", import.meta.url),
);
const writingsDir = fileURLToPath(
  new URL("../../../test-fixtures/activities/writings/", import.meta.url),
);
const codingDir = fileURLToPath(
  new URL("../../../test-fixtures/activities/coding/", import.meta.url),
);
const evalsDir = fileURLToPath(
  new URL("../../../test-fixtures/activities/evals/", import.meta.url),
);

describe("runValidate — tutors (local files)", () => {
  it("accepts a valid tutor and reports its model", async () => {
    const outcome = await runValidate(`${tutorsDir}test-tutor.yaml`, "tutor");

    expect(outcome.kind).toBe("tutor");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "tutor" && outcome.result.ok) {
      expect(outcome.result.model).toBe("test-model");
      expect(outcome.result.prompt.length).toBeGreaterThan(0);
    }
  });

  it("accepts a tutor that opts into a built-in tool", async () => {
    const outcome = await runValidate(`${tutorsDir}tools-tutor.yaml`, "tutor");

    expect(outcome.kind).toBe("tutor");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "tutor" && outcome.result.ok) {
      expect(outcome.result.tools).toEqual(["random_number"]);
    }
  });

  it("rejects a tutor naming a tool the catalog does not offer", async () => {
    const outcome = await runValidate(`${tutorsDir}broken-tools-tutor.yaml`, "tutor");

    expect(outcome.result.ok).toBe(false);
    if (!outcome.result.ok) {
      expect(outcome.result.errors[0]?.code).toBe("TUTOR_SCHEMA_ERROR");
    }
  });

  // The real-model fixture tutors back e2e chat specs, where a schema break would
  // surface as an opaque chat timeout — and the vision one only in a local
  // @live-llm run. This CI-run check names the break directly.
  it.each(["vision-tutor.yaml", "live-tutor.yaml", "live-tools-tutor.yaml", "board-tutor.yaml"])(
    "keeps the live e2e fixture %s valid",
    async (fixture) => {
      const outcome = await runValidate(`${tutorsDir}${fixture}`, "tutor");

      expect(outcome.result.ok).toBe(true);
    },
  );
});

// A missing file is an error result for every activity kind, never a throw.
it.each([
  [`${tutorsDir}does-not-exist.yaml`, "tutor"],
  [`${quizzesDir}does-not-exist.yaml`, "quiz"],
  [`${codingDir}does-not-exist.yaml`, "coding"],
] as const)("reports missing %s as FETCH_FAILED (--kind %s)", async (file, kind) => {
  const outcome = await runValidate(file, kind);

  expect(outcome.result).toMatchObject({ ok: false, errors: [{ code: "FETCH_FAILED" }] });
});

describe("runValidate — fragment libraries (local files)", () => {
  it("accepts a valid fragment file and lists its fragments", async () => {
    const outcome = await runValidate(`${tutorsDir}test-fragments-a.yaml`, "fragment");

    expect(outcome.kind).toBe("fragment");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "fragment" && outcome.result.ok) {
      expect(outcome.result.fragmentFileId).toBe("test-fragments-a");
      expect(outcome.result.fragmentIds.length).toBeGreaterThan(0);
    }
  });
});

describe("runValidate — quizzes (local files)", () => {
  it("accepts a valid quiz and reports its model + question count", async () => {
    const outcome = await runValidate(`${quizzesDir}test-quiz.yaml`, "quiz");

    expect(outcome.kind).toBe("quiz");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "quiz" && outcome.result.ok) {
      expect(outcome.result.model).toBe("test-model");
      expect(outcome.result.questionCount).toBeGreaterThan(0);
    }
  });
});

describe("runValidate — writing activities (local files)", () => {
  it("accepts a valid writing activity and reports its model", async () => {
    const outcome = await runValidate(`${writingsDir}test-writing.yaml`, "writing");

    expect(outcome.kind).toBe("writing");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "writing" && outcome.result.ok) {
      expect(outcome.result.model).toBe("RedHatAI/gemma-4-31B-it-FP8-Dynamic");
    }
  });
});

describe("runValidate — coding activities (local files)", () => {
  it("accepts a valid coding activity and reports its model", async () => {
    const outcome = await runValidate(`${codingDir}test-coding.yaml`, "coding");

    expect(outcome.kind).toBe("coding");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "coding" && outcome.result.ok) {
      expect(outcome.result.model).toBe("test-model");
      expect(outcome.result.codingId).toBe("test-coding");
    }
  });
});

describe("runValidate — evals (local files)", () => {
  it("accepts a valid eval and reports its target + case count", async () => {
    const outcome = await runValidate(`${evalsDir}test-eval.yaml`, "eval");

    expect(outcome.kind).toBe("eval");
    expect(outcome.result.ok).toBe(true);
    if (outcome.kind === "eval" && outcome.result.ok) {
      expect(outcome.result.evalFile.id).toBe("test-eval");
      expect(outcome.result.targetUrl).toMatch(/quizzes\/test-quiz\.yaml$/);
      expect(outcome.result.caseCount).toBe(2);
      // The target's grading prompts come from the app's own dump seam.
      expect(outcome.result.kind).toBe("quiz");
      if (outcome.result.kind === "quiz") {
        expect(outcome.result.quizDump.grading.questions[0]?.id).toBe("q1");
      }
    }
  });

  it("rejects the committed broken eval with EVAL_SCHEMA errors", async () => {
    const outcome = await runValidate(`${evalsDir}broken-eval.yaml`, "eval");

    expect(outcome.result.ok).toBe(false);
    if (!outcome.result.ok) {
      expect(outcome.result.errors[0]?.code).toBe("EVAL_SCHEMA");
    }
  });

  it("reports a missing eval file as an EVAL_READ error (no throw)", async () => {
    const outcome = await runValidate(`${evalsDir}does-not-exist.yaml`, "eval");

    expect(outcome.result.ok).toBe(false);
    if (!outcome.result.ok) {
      expect(outcome.result.errors[0]?.code).toBe("EVAL_READ");
    }
  });
});
