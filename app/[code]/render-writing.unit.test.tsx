import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// The writing module's student render when the activity's YAML does not load. The
// surface itself has its own browser test (_writing/writing-surface.browser.test.tsx).

const loadWriting = vi.hoisted(() => vi.fn());

vi.mock("@/lib/writing-fetch", () => ({ loadWriting }));
vi.mock("@/lib/writing-store", () => ({ getSubmission: vi.fn() }));
vi.mock("@/lib/session", () => ({ getSession: vi.fn() }));
vi.mock("./_writing/writing-surface", () => ({
  WritingSurface: () => <div data-testid="surface" />,
}));
// The button itself is tested in components/problem-button.browser.test.tsx.
vi.mock("@/components/problem-button", () => ({
  ProblemButton: ({ code }: { code: string }) => <div data-testid="problem">{code}</div>,
}));

import type { CodeEntry } from "@/lib/code-store";
import { RenderWriting } from "./render-writing";

it("unloadable activity → the notice with the reason and the technical problem button", async () => {
  loadWriting.mockResolvedValue({ ok: false, message: "Writing file is unreachable." });
  const html = renderToStaticMarkup(
    await RenderWriting({
      entry: { fileUrl: "https://example.com/api/files/w" } as CodeEntry,
      code: "a1b2c3d4e5",
      threadId: "t1",
      threadToken: "tok",
    }),
  );
  expect(html).toContain("This writing activity cannot be opened");
  expect(html).toContain("Writing file is unreachable.");
  expect(html).toContain('data-testid="problem">a1b2c3d4e5<');
  expect(html).not.toContain('data-testid="surface"');
});
