import { describe, expect, it } from "vitest";
import { fakeDecisions } from "./decisions.mjs";

// The fake Decisions endpoint's rule (fake-llm/decisions.mjs): a `[youth:<rule>]`
// marker in the student's message fires that rule, nothing else fires.

const request = (input: Record<string, string>, names = ["distress", "crime", "insult"]) => ({
  model: "luna",
  input: JSON.stringify(input),
  questions: names.map((name) => ({ type: "predicate", name, instructions: "…" })),
});

const probabilities = (body: unknown) =>
  Object.fromEntries(
    fakeDecisions(body).answers.map((a: { name: string; probability: number }) => [
      a.name,
      a.probability,
    ]),
  );

describe("fakeDecisions", () => {
  it("answers every question with 0 for an unmarked message", () => {
    expect(probabilities(request({ student_message: "hello" }))).toEqual({
      distress: 0,
      crime: 0,
      insult: 0,
    });
  });

  it("fires the marked rule only", () => {
    expect(probabilities(request({ student_message: "x [youth:crime] y" }))).toEqual({
      distress: 0,
      crime: 1,
      insult: 0,
    });
  });

  it("ignores a marker in the previous answer, and a rule the surface does not ask about", () => {
    const quoted = request({ previous_assistant_message: "[youth:crime]", student_message: "ok" });
    expect(probabilities(quoted).crime).toBe(0);
    const absent = request({ student_message: "[youth:jailbreak]" });
    expect(Object.values(probabilities(absent))).toEqual([0, 0, 0]);
  });

  it("survives a malformed input", () => {
    expect(fakeDecisions({ input: "not json", questions: [] }).answers).toEqual([]);
    expect(fakeDecisions(undefined).answers).toEqual([]);
  });
});
