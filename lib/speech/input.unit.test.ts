import { describe, expect, it } from "vitest";
import type { Comprehension } from "@/lib/quiz-comprehension";
import { billableCharacters, buildSsml, speechInput, speechKey } from "@/lib/speech/input";

const passage: Comprehension = {
  modes: ["listen"],
  language: "de-DE",
  voice: "de-DE-Mia",
  text: "  Hallo {{fragment a}}\n",
};

const dialogue: Comprehension = {
  modes: ["listen", "read"],
  language: "de-DE",
  speakers: { Mia: "de-DE-Mia", Klaus: "de-DE-Klaus" },
  dialogue: [
    { speaker: "Mia", text: "Tom & Jerry?" },
    { speaker: "Klaus", text: `<break/> "Ja" 'nein'` },
    { speaker: "Mia", text: "Gut." },
  ],
};

const keyOf = (comprehension: Comprehension) => speechKey(speechInput(comprehension));

describe("buildSsml", () => {
  it("speaks the turns in order, each with its voice, as escaped text without the names", () => {
    expect(buildSsml(speechInput(dialogue))).toBe(
      '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="de-DE">' +
        '<voice name="de-DE-Mia:MAI-Voice-2.1">Tom &amp; Jerry?</voice>' +
        '<voice name="de-DE-Klaus:MAI-Voice-2.1">&lt;break/&gt; &quot;Ja&quot; &apos;nein&apos;</voice>' +
        '<voice name="de-DE-Mia:MAI-Voice-2.1">Gut.</voice>' +
        "</speak>",
    );
  });

  it("keeps fragment markers of a passage literal", () => {
    expect(buildSsml(speechInput(passage))).toContain(">Hallo {{fragment a}}</voice>");
  });
});

describe("speechKey", () => {
  // Pinned: a changed key silently orphans every stored recording.
  it("stays the same for the same speech", () => {
    expect(keyOf(passage)).toMatchInlineSnapshot(
      `"b7d01d1eb074bb9cce96d3eed4af4193bbd9866a3360fd600ee8f06ba0fd845c"`,
    );
  });

  it("ignores the modes and the names of the speakers", () => {
    expect(keyOf({ ...passage, modes: ["both", "read"] })).toBe(keyOf(passage));
    expect(
      keyOf({
        ...dialogue,
        speakers: { A: "de-DE-Mia", B: "de-DE-Klaus" },
        dialogue: dialogue.dialogue?.map(({ speaker, text }) => ({
          speaker: speaker === "Mia" ? "A" : "B",
          text,
        })),
      }),
    ).toBe(keyOf(dialogue));
  });

  it.each<[string, Partial<Comprehension>]>([
    ["the text", { text: "Hallo!" }],
    ["the voice", { voice: "de-DE-Klaus" }],
    ["the language", { language: "de" }],
  ])("changes with %s", (_what, change) => {
    expect(keyOf({ ...passage, ...change })).not.toBe(keyOf(passage));
  });
});

describe("billableCharacters", () => {
  it("counts every character once and Han characters twice, without names or markup", () => {
    const count = (text: string) => billableCharacters(speechInput({ ...passage, text }));
    expect(count("a b, ä😀")).toBe(7);
    expect(count("<b>&")).toBe(4);
    expect(count("漢字 kana かな")).toBe(12);
    expect(billableCharacters(speechInput(dialogue))).toBe(12 + 20 + 4);
  });
});
