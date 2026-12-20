import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

// lib/thread-token.ts stays real in tests and derives its HMAC key from
// AUTH_SECRET, so every unit test gets one (reset with all env stubs after it).
beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret");
  // No unit test talks to a database: an unmocked store fails loudly in getPool()
  // instead of reaching whatever DATABASE_URL the shell or .env points at.
  vi.stubEnv("DATABASE_URL", "");
  // The LLM providers the stages configure (docs/ai-models.md): OpenRouter, the
  // default, and the optional SCCH. Placeholder values only — no unit test reaches
  // a provider; a test of an unconfigured provider stubs its setting empty.
  vi.stubEnv("OPENROUTER_API_KEY", "sk-or-unit-test");
  vi.stubEnv("SCCH_BASE_URL", "https://scch.unit.test/v1");
  vi.stubEnv("SCCH_API_KEY", "sk-unit-test");
});

afterEach(() => {
  cleanup();
});
