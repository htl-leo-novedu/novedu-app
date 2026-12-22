import { assert, describe, expect, it } from "vitest";
import { FragmentFileSchema, parseYaml, validate } from "@/lib/prompt-fragments";
import { TutorSchema } from "./schemas";
import { LIB_A_YAML, LIB_B_YAML, TUTOR_YAML } from "./test-fixtures";

describe("parseYaml", () => {
  it("parses the synthetic tutor fixture", () => {
    const result = parseYaml(TUTOR_YAML);
    expect(result.ok).toBe(true);
  });

  it("reports YAML_PARSE_ERROR for malformed YAML", () => {
    const result = parseYaml("foo: [1, 2"); // unterminated flow sequence
    expect(result).toMatchObject({ ok: false, error: { code: "YAML_PARSE_ERROR" } });
  });
});

describe("validate — tutor", () => {
  it("accepts the synthetic tutor fixture", () => {
    const parsed = parseYaml(TUTOR_YAML);
    assert(parsed.ok, "precondition: tutor YAML must parse");
    const result = validate(parsed.value, TutorSchema, "TUTOR_SCHEMA_ERROR");
    expect(result.ok).toBe(true);
  });

  it("rejects a tutor missing prompt.tutor_instructions", () => {
    const parsed = parseYaml(TUTOR_YAML);
    assert(parsed.ok, "precondition");
    const broken = structuredClone(parsed.value) as { prompt: Record<string, unknown> };
    delete broken.prompt.tutor_instructions;
    const result = validate(broken, TutorSchema, "TUTOR_SCHEMA_ERROR");
    assert(!result.ok);
    expect(result.error.code).toBe("TUTOR_SCHEMA_ERROR");
    expect(result.error.zodIssues).toMatchObject({
      properties: {
        prompt: { properties: { tutor_instructions: { errors: [expect.any(String)] } } },
      },
    });
  });

  it("rejects unknown top-level keys (strictObject)", () => {
    const result = validate({ surprise: true }, TutorSchema, "TUTOR_SCHEMA_ERROR");
    expect(result.ok).toBe(false);
  });

  it("defaults llm.provider to OpenRouter, accepts Azure Foundry, rejects junk", () => {
    const parsed = parseYaml(TUTOR_YAML);
    assert(parsed.ok, "precondition");
    const tutor = structuredClone(parsed.value) as { llm: Record<string, unknown> };

    const defaulted = validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR");
    expect(defaulted.ok && defaulted.data.llm.provider).toBe("OpenRouter");

    tutor.llm.provider = "Azure Foundry";
    const foundry = validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR");
    expect(foundry.ok && foundry.data.llm.provider).toBe("Azure Foundry");

    tutor.llm.provider = "OpenAI";
    expect(validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR").ok).toBe(false);
  });

  it("sends SCCH's Gemma 4 without a provider to SCCH", () => {
    const parsed = parseYaml(TUTOR_YAML);
    assert(parsed.ok, "precondition");
    const tutor = structuredClone(parsed.value) as { llm: Record<string, unknown> };
    tutor.llm.model = "RedHatAI/gemma-4-31B-it-FP8-Dynamic";
    const result = validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR");
    expect(result.ok && result.data.llm.provider).toBe("SCCH");
  });

  it("leaves llm.reasoning unset, accepts every level, rejects junk", () => {
    const parsed = parseYaml(TUTOR_YAML);
    assert(parsed.ok, "precondition");
    const tutor = structuredClone(parsed.value) as { llm: Record<string, unknown> };

    const absent = validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR");
    expect(absent.ok && absent.data.llm.reasoning).toBeUndefined();

    for (const level of ["none", "minimal", "low", "medium", "high", "xhigh"]) {
      tutor.llm.reasoning = level;
      const pinned = validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR");
      expect(pinned.ok && pinned.data.llm.reasoning).toBe(level);
    }

    tutor.llm.reasoning = "turbo";
    expect(validate(tutor, TutorSchema, "TUTOR_SCHEMA_ERROR").ok).toBe(false);
  });
});

describe("validate — fragment file", () => {
  it("accepts both synthetic fragment files", () => {
    for (const body of [LIB_A_YAML, LIB_B_YAML]) {
      const parsed = parseYaml(body);
      assert(parsed.ok, "precondition: fragment file must parse");
      const result = validate(parsed.value, FragmentFileSchema, "FRAGMENT_FILE_SCHEMA_ERROR");
      expect(result.ok).toBe(true);
    }
  });

  it("rejects a fragment file with an empty fragments array", () => {
    const result = validate(
      { id: "x", fragments: [] },
      FragmentFileSchema,
      "FRAGMENT_FILE_SCHEMA_ERROR",
    );
    expect(result.ok).toBe(false);
  });

  it("rejects an array input_schema property without items", () => {
    const file = {
      id: "x",
      fragments: [
        {
          id: "f",
          content: "hi",
          input_schema: { type: "object", required: [], properties: { xs: { type: "array" } } },
        },
      ],
    };
    const result = validate(file, FragmentFileSchema, "FRAGMENT_FILE_SCHEMA_ERROR");
    expect(result.ok).toBe(false);
  });
});
