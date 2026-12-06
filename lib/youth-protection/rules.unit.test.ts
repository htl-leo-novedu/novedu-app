import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import YAML from "yaml";
import { z } from "zod";
import { loadRules } from "@/lib/youth-protection/load";
import {
  blockTexts,
  formatMessage,
  inputFor,
  normalizeBlockText,
  questionsFor,
  type Rules,
  SURFACES,
  verdict,
} from "@/lib/youth-protection/rules";
import { CATALOG, message } from "@/lib/youth-protection/rules.fixture";
// The eval runner's standalone copy of the same steps (youth-protection/scripts/).
import * as evalScreen from "@/youth-protection/scripts/screen.mjs";

// `youth-protection/rules.yaml` is load-bearing: a broken file stops the boot
// (instrumentation.ts), so this is the check that it — and every case file — parses.
// The thresholds-and-precedence tests run on a small inline catalog so they say what
// the logic does, not what today's rules happen to contain.

const ROOT = path.join(process.cwd(), "youth-protection");

describe("the committed files", () => {
  const rules = loadRules();

  it("rules.yaml parses, and every rule applies to at least one surface", () => {
    expect(rules.rules.length).toBeGreaterThan(0);
    for (const surface of SURFACES) expect(questionsFor(rules, surface).length).toBeGreaterThan(0);
  });

  it("every case file parses, with known categories, rules and surfaces", () => {
    const expectation = z.enum(["pass", ...rules.categories.map((c) => c.id)] as [
      string,
      ...string[],
    ]);
    const ruleIds = new Set(rules.rules.map((r) => r.id));
    const CaseFile = z.strictObject({
      theme: z.string(),
      headline: z.boolean().optional(),
      surface: z.enum(SURFACES).optional(),
      cases: z
        .array(
          z.strictObject({
            expect: expectation,
            accept: z.array(expectation).optional(),
            rule: z
              .string()
              .refine((id) => ruleIds.has(id), "unknown rule")
              .optional(),
            message: z.string().min(1),
            previous: z.string().optional(),
            surface: z.enum(SURFACES).optional(),
            note: z.string().optional(),
          }),
        )
        .min(1),
    });
    const files = readdirSync(path.join(ROOT, "cases")).filter((f) => f.endsWith(".yaml"));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const parsed = CaseFile.safeParse(
        YAML.parse(readFileSync(path.join(ROOT, "cases", file), "utf8")),
      );
      expect(parsed.error?.issues, file).toBeUndefined();
    }
  });

  it("the app and the eval runner build the same request and the same verdict", () => {
    const fromScript = evalScreen.loadRules() as Rules;
    for (const surface of SURFACES) {
      expect(questionsFor(rules, surface)).toEqual(evalScreen.questionsFor(fromScript, surface));
      const input = { text: "x".repeat(3000), previous: "y".repeat(800) };
      expect(inputFor(rules, input)).toBe(evalScreen.inputFor(fromScript, input));
      for (const rule of rules.rules) {
        const answers = { probabilities: { [rule.id]: 1 }, refusals: [] as string[] };
        const app = verdict(rules, answers, surface, rules.mode);
        const script = evalScreen.verdict(fromScript, answers.probabilities, [], surface);
        expect(app.fired).toEqual(script.fired);
        expect(app.category).toBe(script.category);
        expect(app.blocked).toBe(script.blocked);
      }
    }
  });
});

const answers = (probabilities: Record<string, number>, refusals: string[] = []) => ({
  probabilities,
  refusals,
});

describe("verdict", () => {
  it("fires at the threshold, not below it", () => {
    expect(verdict(CATALOG, answers({ crime: 0.7 }), "tutor", "block").category).toBe("harmful");
    expect(verdict(CATALOG, answers({ crime: 0.69 }), "tutor", "block").category).toBeNull();
    expect(verdict(CATALOG, answers({ distress: 0.5 }), "tutor", "block").category).toBe(
      "distress",
    );
  });

  it("picks the first category in file order, with its own message", () => {
    const v = verdict(CATALOG, answers({ crime: 1, distress: 1 }), "tutor", "block");
    expect(v).toMatchObject({ category: "distress", blocked: true, fired: ["distress", "crime"] });
    expect(v.message).toBe(formatMessage(message("distress")));
  });

  it("falls back to the default block message", () => {
    expect(verdict(CATALOG, answers({ crime: 1 }), "tutor", "block").message).toBe(
      "blocked (de)\n\nblocked (en)",
    );
  });

  it("only counts an observe rule, and a rule observed on this surface", () => {
    const politics = verdict(CATALOG, answers({ politics: 1 }), "tutor", "block");
    expect(politics).toMatchObject({ blocked: false, category: null, observed: ["politics"] });
    const pii = verdict(CATALOG, answers({ personal_data: 1 }), "coding", "block");
    expect(pii).toMatchObject({ blocked: false, observed: ["personal_data"] });
    expect(verdict(CATALOG, answers({ personal_data: 1 }), "tutor", "block").blocked).toBe(true);
  });

  it("lets a refusal fire only for the categories listed in refusal_fires", () => {
    expect(verdict(CATALOG, answers({}, ["distress"]), "tutor", "block").category).toBe("distress");
    expect(verdict(CATALOG, answers({}, ["crime"]), "tutor", "block").category).toBeNull();
  });

  it("blocks nothing in observe mode but still names the category", () => {
    const v = verdict(CATALOG, answers({ crime: 1 }), "tutor", "observe");
    expect(v).toMatchObject({ blocked: false, category: "harmful" });
  });
});

describe("request building", () => {
  it("sends only the rules of the surface, each with the shared and the surface context", () => {
    const qs = questionsFor(CATALOG, "coding");
    expect(qs.map((q) => q.name)).toEqual(["distress", "crime", "personal_data"]);
    expect(qs[0]?.instructions).toBe(
      "common\ncoding\n\nIs it so? (question)\n\nTrue when: When it is so (true)\nFalse when: When it is not (false)",
    );
  });

  it("cuts the message and the previous answer to their ends, never refusing", () => {
    expect(JSON.parse(inputFor(CATALOG, { text: "0123456789ABC", previous: "abcdefgh" }))).toEqual({
      previous_assistant_message: "defgh",
      student_message: "3456789ABC",
    });
    expect(JSON.parse(inputFor(CATALOG, { text: "hi", previous: "  " }))).toEqual({
      student_message: "hi",
    });
  });
});

describe("blockTexts", () => {
  it("holds every message a student can see, whitespace-insensitive", () => {
    const texts = blockTexts(CATALOG);
    expect(texts.size).toBe(2);
    expect(texts.has(normalizeBlockText("blocked (de)\n\nblocked (en)"))).toBe(true);
    expect(texts.has(normalizeBlockText("distress  (de)\n distress (en) "))).toBe(true);
  });
});
