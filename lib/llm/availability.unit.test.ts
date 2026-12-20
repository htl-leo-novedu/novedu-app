import { describe, expect, it, vi } from "vitest";
import { providerUnavailableReason } from "@/lib/llm/availability";

describe("providerUnavailableReason", () => {
  it("SCCH without SCCH_BASE_URL or SCCH_API_KEY returns a teacher-readable reason", () => {
    vi.stubEnv("SCCH_API_KEY", "");
    const reason = providerUnavailableReason("SCCH");
    expect(reason).toContain("SCCH");
    expect(reason).toContain("SCCH_API_KEY");
    vi.stubEnv("SCCH_API_KEY", "sk-test");
    vi.stubEnv("SCCH_BASE_URL", "");
    expect(providerUnavailableReason("SCCH")).toContain("SCCH_BASE_URL");
  });

  it("SCCH with its base URL and key configured is available", () => {
    vi.stubEnv("SCCH_BASE_URL", "https://scch.test/v1");
    vi.stubEnv("SCCH_API_KEY", "sk-test");
    expect(providerUnavailableReason("SCCH")).toBeNull();
  });

  it("Azure Foundry without AZURE_FOUNDRY_ENDPOINT returns a teacher-readable reason", () => {
    vi.stubEnv("AZURE_FOUNDRY_ENDPOINT", "");
    const reason = providerUnavailableReason("Azure Foundry");
    expect(reason).toContain("Azure Foundry");
    expect(reason).toContain("AZURE_FOUNDRY_ENDPOINT");
  });

  it("Azure Foundry with the endpoint configured is available", () => {
    vi.stubEnv("AZURE_FOUNDRY_ENDPOINT", "https://res.openai.azure.com");
    expect(providerUnavailableReason("Azure Foundry")).toBeNull();
  });

  it("OpenRouter without OPENROUTER_API_KEY returns a teacher-readable reason", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "");
    const reason = providerUnavailableReason("OpenRouter");
    expect(reason).toContain("OpenRouter");
    expect(reason).toContain("OPENROUTER_API_KEY");
  });

  it("OpenRouter with the key configured is available", () => {
    vi.stubEnv("OPENROUTER_API_KEY", "sk-or-test");
    expect(providerUnavailableReason("OpenRouter")).toBeNull();
  });
});
