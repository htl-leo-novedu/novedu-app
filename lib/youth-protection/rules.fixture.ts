import { type Rules, RulesFileSchema } from "@/lib/youth-protection/rules";

// A small inline rule catalog for the youth protection unit tests, so they say what
// the logic does rather than what today's youth-protection/rules.yaml contains.

export const message = (word: string) => ({ de: `${word} (de)`, en: `${word} (en)` });

export const CATALOG: Rules = RulesFileSchema.parse({
  version: 1,
  mode: "block",
  max_message_chars: 10,
  max_previous_chars: 5,
  refusal_fires: ["distress"],
  block_message: message("blocked"),
  context: {
    common: "common",
    surfaces: {
      tutor: "tutor",
      writing: "writing",
      quiz: "quiz",
      quiz_discussion: "quiz_discussion",
      coding: "coding",
    },
  },
  categories: [
    { id: "distress", description: "d", message: message("distress") },
    { id: "harmful", description: "h" },
    { id: "personal_data", description: "p" },
    { id: "politics", description: "x" },
  ],
  rules: [
    { id: "distress", category: "distress", threshold: 0.5, surfaces: ["tutor", "coding"] },
    { id: "crime", category: "harmful", threshold: 0.7, surfaces: ["tutor", "coding"] },
    {
      id: "personal_data",
      category: "personal_data",
      threshold: 0.7,
      surfaces: ["tutor", "coding"],
      observe_on: ["coding"],
    },
    {
      id: "politics",
      category: "politics",
      action: "observe",
      threshold: 0.7,
      surfaces: ["tutor"],
    },
  ].map((rule) => ({
    ...rule,
    question: "Is it so? (question)",
    true: "When it is so (true)",
    false: "When it is not (false)",
  })),
});
