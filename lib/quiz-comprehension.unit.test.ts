import { assert, describe, expect, it } from "vitest";
import { stringify } from "yaml";
import { formatZodIssues } from "@/lib/prompt-fragments";
import { ComprehensionSchema, materialText } from "@/lib/quiz-comprehension";
import { checkQuizValue } from "@/lib/quiz-validate";
import { parseQuiz, toPublicQuiz } from "@/lib/quiz-yaml";

// One schema, three readers: the authoring check, the lenient runtime parser and the
// student projection. Its rules are tested once here, then that each reader applies them.

const PASSAGE = {
  modes: ["listen"],
  language: "de-DE",
  voice: "de-DE-Mia",
  text: "Geheime Durchsage.",
};
const DIALOGUE = {
  modes: ["listen", "read", "both"],
  language: "de-DE",
  speakers: { Mia: "de-DE-Mia", Klaus: "de-DE-Klaus" },
  dialogue: [
    { speaker: "Mia", text: " Wo bist du? " },
    { speaker: "Klaus", text: "Hier!" },
  ],
};
const READING = { modes: ["read"], language: "de-DE", text: "Ein Text." };

const turns = (...texts: string[]) => texts.map((text) => ({ speaker: "Mia", text }));

/** The paths of everything the schema objects to; empty when it accepts. */
const problems = (comprehension: unknown) => {
  const result = ComprehensionSchema.safeParse(comprehension);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
};

describe("ComprehensionSchema", () => {
  it.each<[string, unknown]>([
    ["a passage to listen to", PASSAGE],
    ["a dialogue in every mode", DIALOGUE],
    ["a text to read", READING],
    ["a dialogue to read, without voices", { ...DIALOGUE, modes: ["read"], speakers: undefined }],
    ["a long text to read", { ...READING, text: "a".repeat(10_000) }],
    [
      "exactly 3,000 characters over two turns",
      { ...DIALOGUE, dialogue: turns("ä".repeat(1500), "😀".repeat(1500)) },
    ],
    ["fragment markers as plain text", { ...PASSAGE, text: "{{fragment rules}} {{file code}}" }],
    ["a language without a region", { ...PASSAGE, language: "de" }],
  ])("accepts %s", (_case, comprehension) => {
    expect(problems(comprehension)).toEqual([]);
  });

  it.each<[string, unknown, string[]]>([
    ["no modes", { ...PASSAGE, modes: [] }, ["modes"]],
    ["an unknown mode", { ...PASSAGE, modes: ["watch"] }, ["modes.0"]],
    ["a repeated mode", { ...PASSAGE, modes: ["listen", "listen"] }, ["modes"]],
    ["no language", { ...PASSAGE, language: undefined }, ["language"]],
    ["a language in words", { ...PASSAGE, language: "Deutsch" }, ["language"]],
    ["neither text nor dialogue", { ...PASSAGE, text: undefined }, [""]],
    ["text and dialogue", { ...DIALOGUE, text: "x" }, ["dialogue"]],
    ["a blank text", { ...READING, text: " \n" }, ["text"]],
    ["control characters", { ...PASSAGE, text: "a\u0007b" }, ["text"]],
    ["an empty dialogue", { ...DIALOGUE, dialogue: [] }, ["dialogue"]],
    ["a blank turn", { ...DIALOGUE, dialogue: turns("a", " ") }, ["dialogue.1.text"]],
    ["an uploaded recording", { ...PASSAGE, audio: "x.mp3" }, [""]],
    ["a passage without a voice", { ...PASSAGE, voice: undefined }, ["voice"]],
    ["a dialogue without speakers", { ...DIALOGUE, speakers: undefined }, ["speakers"]],
    ["speakers for a passage", { ...PASSAGE, speakers: {} }, ["speakers"]],
    ["one voice for a dialogue", { ...DIALOGUE, voice: "de-DE-Mia" }, ["voice"]],
    ["a voice for a text to read", { ...READING, voice: "de-DE-Mia" }, ["voice"]],
    ["speakers for a dialogue to read", { ...DIALOGUE, modes: ["read"] }, ["speakers"]],
    ["a model suffix", { ...PASSAGE, voice: "de-DE-Mia:MAI-Voice-2.1" }, ["voice"]],
    ["SSML as a voice", { ...PASSAGE, voice: '<voice name="de-DE-Mia">' }, ["voice"]],
    ["a voice of another language", { ...PASSAGE, voice: "en-US-Harper" }, ["voice"]],
    [
      "a speaker's voice of another language",
      { ...DIALOGUE, speakers: { ...DIALOGUE.speakers, Klaus: "en-US-Harper" } },
      ["speakers.Klaus"],
    ],
    [
      "an undeclared speaker",
      { ...DIALOGUE, dialogue: [...DIALOGUE.dialogue, { speaker: "toString", text: "Hm?" }] },
      ["dialogue.2.speaker"],
    ],
    [
      "3,001 characters over two turns",
      { ...DIALOGUE, dialogue: turns("ä".repeat(1500), "ä".repeat(1501)) },
      ["dialogue"],
    ],
    ["3,001 characters in a passage", { ...PASSAGE, text: "a".repeat(3001) }, ["text"]],
    ["51 spoken turns", { ...DIALOGUE, dialogue: turns(...Array(51).fill("a")) }, ["dialogue"]],
  ])("refuses %s", (_case, comprehension, paths) => {
    expect(problems(comprehension)).toEqual(paths);
  });
});

describe("materialText", () => {
  it("labels the turns of a dialogue in order", () => {
    expect(materialText(DIALOGUE)).toBe("Mia: Wo bist du?\nKlaus: Hier!");
    expect(materialText(READING)).toBe("Ein Text.");
  });
});

const quiz = (comprehension: unknown) => ({
  id: "q",
  llm: { model: "m" },
  questions: [
    { id: "plain", question: "Plain?", evaluation: "Geheimes Kriterium" },
    { id: "durchsage", question: "Was?", evaluation: "Geheimes Kriterium", comprehension },
  ],
});

describe("a quiz with comprehension", () => {
  it("is checked with the question's path", () => {
    expect(checkQuizValue(quiz(DIALOGUE)).ok).toBe(true);
    const result = checkQuizValue(quiz({ ...PASSAGE, audio: "x" }));
    assert(!result.ok);
    expect(formatZodIssues(result.errors[0]?.zodIssues).join()).toContain(
      "questions.1.comprehension",
    );
  });

  it("does not load when the material is malformed, and names the question but not the text", () => {
    for (const broken of [{ ...PASSAGE, voice: "x" }, { ...PASSAGE, audio: "x" }, null, "text"]) {
      const result = parseQuiz(stringify(quiz(broken)));
      assert(!result.ok);
      expect(result.message).toContain("durchsage");
      expect(result.message).not.toContain("Geheime");
    }
  });

  it("sends students the transcript only when a mode shows it, and never the voices", () => {
    const publicQuestion = (comprehension: unknown) => {
      const result = parseQuiz(stringify(quiz(comprehension)));
      assert(result.ok);
      const shipped = toPublicQuiz(result.quiz);
      expect(JSON.stringify(shipped)).not.toMatch(/Kriterium|de-DE-/);
      expect(shipped.questions[0]).not.toHaveProperty("comprehension");
      return shipped.questions[1]?.comprehension;
    };
    expect(publicQuestion(PASSAGE)).toEqual({ modes: ["listen"], language: "de-DE" });
    expect(publicQuestion(DIALOGUE)).toEqual({
      modes: ["listen", "read", "both"],
      language: "de-DE",
      transcript: [
        { speaker: "Mia", text: "Wo bist du?" },
        { speaker: "Klaus", text: "Hier!" },
      ],
    });
  });
});
