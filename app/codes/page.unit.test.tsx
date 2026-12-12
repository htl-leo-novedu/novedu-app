import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// `app/codes/page.tsx` gates the teacher: a non-teacher (incl. a teacher in
// student mode) is denied before the list renders. The list is stubbed; its own
// tests are in `_list/codes-list.unit.test.tsx`.

const isEffectiveTeacher = vi.hoisted(() => vi.fn());

vi.mock("@/lib/student-mode", () => ({ isEffectiveTeacher }));
vi.mock("./_list/codes-list", () => ({
  CodesList: ({ sp }: { sp: unknown }) => <div data-testid="list" data-sp={JSON.stringify(sp)} />,
}));

import CodesPage from "./page";

const render = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await CodesPage({ searchParams: Promise.resolve(sp) }));

beforeEach(() => {
  isEffectiveTeacher.mockResolvedValue(true);
});

it("denies a non-teacher without rendering the list", async () => {
  isEffectiveTeacher.mockResolvedValue(false);
  const html = await render();
  expect(html).toContain("Access denied");
  expect(html).not.toContain("data-testid");
});

it("hands a teacher's search params to the list", async () => {
  const html = await render({ q: "x" });
  expect(html).toContain('data-testid="list"');
  expect(html).toContain("&quot;q&quot;:&quot;x&quot;");
});
