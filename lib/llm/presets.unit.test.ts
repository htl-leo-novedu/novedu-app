import { describe, expect, it } from "vitest";
import { LLM_OVERRIDE_PRESETS } from "@/lib/llm/presets";

// The code form's quick picks (docs/codes.md): every GPT pick carries `medium`
// while the SCCH picks leave the level to the provider.

describe("LLM_OVERRIDE_PRESETS", () => {
  it("sets medium on every OpenRouter pick and no level on an SCCH pick", () => {
    for (const preset of LLM_OVERRIDE_PRESETS) {
      expect(preset.reasoning).toBe(preset.provider === "OpenRouter" ? "medium" : undefined);
    }
  });

  it("has unique labels (the dropdown's option values)", () => {
    const labels = LLM_OVERRIDE_PRESETS.map((p) => p.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it("offers no Azure Foundry pick", () => {
    expect(LLM_OVERRIDE_PRESETS.some((p) => p.provider === "Azure Foundry")).toBe(false);
  });
});
