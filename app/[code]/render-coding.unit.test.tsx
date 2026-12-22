import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The coding module's student render: it mints (or re-displays) the caller's
// personal API key via `getOrCreateCodingKey`, then shows the connection block plus
// the mandatory attribution notice — or a "temporarily unavailable" notice when the
// key store fails. `loadCoding` is mocked (no DB/YAML fetch).
// The "use client" `CodingConnection` is replaced by a stub that renders its props serialized: props cross into the RSC payload even
// where the component never renders them, so the markup alone cannot show a leak.
// Invoked directly (it is an async server component); runs in CI.

const loadCoding = vi.hoisted(() => vi.fn());
const getOrCreateCodingKey = vi.hoisted(() => vi.fn());

// The button itself is tested in components/problem-button.browser.test.tsx.
vi.mock("@/components/problem-button", () => ({
  ProblemButton: ({ code }: { code: string }) => <div data-testid="problem">{code}</div>,
}));
vi.mock("@/lib/coding-fetch", () => ({ loadCoding }));
vi.mock("@/lib/coding-key-store", () => ({ getOrCreateCodingKey }));
vi.mock("./_coding/coding-connection", () => ({
  CodingConnection: (props: object) => (
    <div data-testid="coding-connection" data-props={JSON.stringify(props)} />
  ),
}));

import type { CodeEntry } from "@/lib/code-store";
import { RenderCoding } from "./render-coding";

const entry = {
  code: "a1b2c3d4e5",
  module: "coding",
  fileUrl: "https://example.com/api/files/c",
} as unknown as CodeEntry;

async function render() {
  const element = await RenderCoding({ entry, code: "a1b2c3d4e5", userId: "u1" });
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  loadCoding.mockResolvedValue({ ok: true, coding: { title: "My Coding Activity" } });
});

describe("RenderCoding", () => {
  it.each([
    ["a working page", { ok: true, coding: { title: "T" } }, { apiKey: "nvk-abc123" }],
    ["an unloadable YAML", { ok: false, message: "unreachable" }, { apiKey: "nvk-abc123" }],
    ["an unavailable key store", { ok: true, coding: { title: "T" } }, null],
  ])("offers the technical problem button on %s", async (_name, coding, key) => {
    loadCoding.mockResolvedValue(coding);
    getOrCreateCodingKey.mockResolvedValue(key);
    expect(await render()).toContain('data-testid="problem">a1b2c3d4e5<');
  });

  it("key minted → renders the personal key + the attribution notice", async () => {
    getOrCreateCodingKey.mockResolvedValue({
      code: "a1b2c3d4e5",
      userId: "u1",
      apiKey: "nvk-abc123",
      createdAt: new Date("2026-06-10T10:00:00Z"),
    });
    const html = await render();
    expect(getOrCreateCodingKey).toHaveBeenCalledWith("a1b2c3d4e5", "u1");
    expect(html).toContain("nvk-abc123");
    expect(html).toContain("recorded with your name for your teacher");
    expect(html).toContain("not stored");
    expect(html).not.toContain("temporarily unavailable");
  });

  it("key store failure (null) → renders the unavailable notice, no key/connection block", async () => {
    getOrCreateCodingKey.mockResolvedValue(null);
    const html = await render();
    expect(html).toContain("Connection details temporarily unavailable");
    expect(html).not.toContain("recorded with your name");
  });

  it("never puts the teacher's prompt, the pinned model or the provider into the markup or the client props", async () => {
    loadCoding.mockResolvedValue({
      ok: true,
      coding: {
        title: "My Coding Activity",
        instructions: "SECRET-PROMPT-XYZ",
        model: "secret-model-id",
        provider: "Azure Foundry",
      },
    });
    getOrCreateCodingKey.mockResolvedValue({
      code: "a1b2c3d4e5",
      userId: "u1",
      apiKey: "nvk-abc123",
      createdAt: new Date("2026-06-10T10:00:00Z"),
    });
    const html = await render();
    expect(html).toContain("My Coding Activity");
    // The key travels only in the serialized props, so they are in `html`.
    expect(html).toContain("nvk-abc123");
    expect(html).not.toContain("SECRET-PROMPT-XYZ");
    expect(html).not.toContain("secret-model-id");
    expect(html).not.toContain("Azure Foundry");
  });
});
