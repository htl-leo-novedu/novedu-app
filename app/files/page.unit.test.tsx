import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FileListRow } from "@/lib/file-store";

// `/files`, rendered on the server with the store mocked: the gate, the URL's filters, sort
// and paging handed to the store as one query (never applied here), the summary line, the
// row actions, and the empty, no-match and unavailable states.

const isEffectiveTeacher = vi.hoisted(() => vi.fn());
const listFiles = vi.hoisted(() => vi.fn());
const listFileOwners = vi.hoisted(() => vi.fn());

vi.mock("@/lib/student-mode", () => ({ isEffectiveTeacher }));
vi.mock("@/lib/session", () => ({ getSession: async () => ({ user: { id: "user-me" } }) }));
vi.mock("@/lib/file-store", () => ({
  listFiles,
  listFileOwners,
  FILE_SORT_COLUMNS: { name: {}, owner: {} },
}));
vi.mock("@/lib/app-origin", () => ({ resolveAppOriginOr: async () => "https://app.test" }));
vi.mock("@/lib/files-actions", () => ({
  deleteSelectedFilesAction: vi.fn(),
  filesDeleteImpactAction: vi.fn(),
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => import("@/tests/mocks/next-link"));

import { unpagedResult } from "@/lib/db/paging";
import FilesPage from "./page";

const ROW: FileListRow = {
  id: "version-1",
  name: "fractions",
  kind: "tutor",
  title: "Fractions",
  description: "Adding and comparing",
  validFrom: new Date("2026-07-20T10:00:00Z"),
  createdBy: "user-me",
  ownerName: "Me Myself",
};

const render = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await FilesPage({ searchParams: Promise.resolve(sp) }));
const text = (html: string) => html.replace(/<[^>]+>/g, "");

beforeEach(() => {
  isEffectiveTeacher.mockResolvedValue(true);
  listFiles.mockResolvedValue(unpagedResult([ROW]));
  listFileOwners.mockResolvedValue([{ userId: "user-ada", label: "Ada Lovelace" }]);
});

it("denies a non-teacher without a query", async () => {
  isEffectiveTeacher.mockResolvedValue(false);
  expect(await render()).toContain("Access denied");
  expect(listFiles).not.toHaveBeenCalled();
});

describe("the query", () => {
  it("defaults to my files in the store's order", async () => {
    await render();
    expect(listFiles).toHaveBeenCalledWith({
      search: undefined,
      createdBy: "user-me",
      paging: { page: 1, pageSize: 20 },
      sort: undefined,
    });
  });

  it("takes the filters, the sort and the page from the URL", async () => {
    await render({ q: " frac ", owner: "all", sort: "-name", page: "2", size: "5" });
    expect(listFiles).toHaveBeenCalledWith({
      search: "frac",
      createdBy: undefined,
      paging: { page: 2, pageSize: 5 },
      sort: { key: "name", dir: "desc" },
    });
  });
});

it("names the applied filters and clears them, keeping the sort", async () => {
  expect(text(await render())).toContain("1 file·Owner: mine");
  const html = await render({ q: "frac", owner: "user-ada", sort: "name" });
  expect(text(html)).toContain("1 file·Owner: Ada Lovelace·Search: “frac”·Clear all");
  expect(html).toContain('href="/files?sort=name"');
});

it("offers copy, create code and edit, and selects a row by its file name", async () => {
  const html = await render();
  const url = encodeURIComponent("https://app.test/api/files/fractions");
  expect(html).toContain('aria-label="Copy URL"');
  expect(html).toContain(`href="/codes/new?module=tutor&amp;file=${url}"`);
  expect(html).toContain('href="/files/edit/fractions"');
  expect(html).toContain('aria-label="Select fractions"');
  expect(html).toContain('title="Adding and comparing"');
});

it("previews the questions of a quiz, and of no other kind", async () => {
  const preview = `/files/preview?url=${encodeURIComponent("https://app.test/api/files/fractions")}`;
  expect(await render()).not.toContain(preview);
  listFiles.mockResolvedValue(unpagedResult([{ ...ROW, kind: "quiz" }]));
  expect(await render()).toContain(`href="${preview}"`);
});

it("links to the preview for a quiz published elsewhere", async () => {
  expect(await render()).toContain('href="/files/preview"');
});

it("offers no code for a fragment library", async () => {
  listFiles.mockResolvedValue(unpagedResult([{ ...ROW, kind: "fragment" }]));
  const html = await render();
  expect(html).not.toContain("/codes/new");
  expect(html).toContain('href="/files/edit/fractions"');
});

it("tells an empty list from a filter that matches nothing", async () => {
  listFiles.mockResolvedValue(unpagedResult([]));
  expect(await render()).toContain("No files yet.");
  const filtered = await render({ q: "nope" });
  expect(filtered).toContain("No files match your filter.");
  expect(filtered).not.toContain("No files yet.");
});

it("shows the notice when the store is unavailable", async () => {
  listFiles.mockResolvedValue(undefined);
  expect(await render()).toContain("Files temporarily unavailable");
});
