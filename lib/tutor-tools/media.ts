import { z } from "zod";
import { billableCharacters } from "@/lib/speech/characters";

// Locales with a pair of managed MAI voices (Harper and Grant). The model
// picks speakers, never voice IDs, SSML, an owner or a destination.
const languages = [
  "de-DE",
  "en-US",
  "cs-CZ",
  "da-DK",
  "es-MX",
  "fi-FI",
  "fr-FR",
  "hi-IN",
  "hu-HU",
  "id-ID",
  "it-IT",
  "ko-KR",
  "nb-NO",
  "nl-NL",
  "pl-PL",
  "pt-BR",
  "pt-PT",
  "ro-RO",
  "ru-RU",
  "sv-SE",
  "th-TH",
  "tr-TR",
  "vi-VN",
  "zh-CN",
] as const;
export const MAX_MEDIA_CHARACTERS = 5000;
// Keep XML validation local so providers see ordinary string constraints.
// biome-ignore lint/suspicious/noControlCharactersInRegex: XML 1.0 excludes these characters.
const invalidXml = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u;
const plain = z
  .string()
  .trim()
  .min(1)
  .refine((text) => text.isWellFormed() && !invalidXml.test(text));
export const mediaInput = z
  .strictObject({
    title: plain.max(120),
    language: z.enum(languages),
    turns: z
      .array(
        z.strictObject({ speaker: z.enum(["A", "B"]), text: plain.max(MAX_MEDIA_CHARACTERS * 2) }),
      )
      .min(1)
      .max(50),
  })
  .refine(
    (value) => billableCharacters({ segments: value.turns }) <= MAX_MEDIA_CHARACTERS,
    "Too long. Offer a shorter script of at most 5,000 billable characters.",
  );
export type MediaInput = z.infer<typeof mediaInput>;
export type MediaResult = { ok: boolean; message: string };
export type CreateMedia = (input: MediaInput) => Promise<MediaResult>;
export const mediaAccepted = {
  ok: true,
  message: "Podcast started. Check progress in [My Media](/media).",
};
export const mediaUnavailable = { ok: false, message: "Podcast creation is unavailable." };
export const MEDIA_BINDING = "tutor-media-binding";
