export const TUTOR_RESPONSE_STYLE_TITLES = {
  direct: "Direct",
  guided: "Guided",
  visual: "Visual",
} as const;

export type TutorResponseStyle = keyof typeof TUTOR_RESPONSE_STYLE_TITLES;

export function isTutorResponseStyle(value: unknown): value is TutorResponseStyle {
  return typeof value === "string" && Object.hasOwn(TUTOR_RESPONSE_STYLE_TITLES, value);
}
