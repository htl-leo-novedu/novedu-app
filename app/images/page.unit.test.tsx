import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ImageListRow } from "@/lib/image-store";

// `/images`, rendered on the server with the store mocked: the gate, the URL's filters, sort
// and paging handed to the store as one query (never applied here), the summary line, the
// row actions, and the empty, no-match and unavailable states.

const isEffectiveTeacher = vi.hoisted(() => vi.fn());
const listImages = vi.hoisted(() => vi.fn());
const listImageOwners = vi.hoisted(() => vi.fn());

vi.mock("@/lib/student-mode", () => ({ isEffectiveTeacher }));
vi.mock("@/lib/session", () => ({ getSession: async () => ({ user: { id: "user-me" } }) }));
vi.mock("@/lib/image-store", () => ({
  listImages,
  listImageOwners,
  IMAGE_SORT_COLUMNS: { name: {}, owner: {} },
}));
vi.mock("@/lib/images-actions", () => ({ deleteSelectedImagesAction: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("next/link", () => import("@/tests/mocks/next-link"));

import { unpagedResult } from "@/lib/db/paging";
import ImagesPage from "./page";

const ROW = {
  id: "0b9d7c1e-0000-4000-8000-000000000001",
  name: "australia-map",
  mimeType: "image/png",
  byteSize: 1_468_006,
  credit: "NDLA",
  validFrom: new Date("2026-07-20T10:00:00Z"),
  createdBy: "user-me",
  ownerName: null,
} as ImageListRow;

const render = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await ImagesPage({ searchParams: Promise.resolve(sp) }));
const text = (html: string) => html.replace(/<[^>]+>/g, "");

beforeEach(() => {
  isEffectiveTeacher.mockResolvedValue(true);
  listImages.mockResolvedValue(unpagedResult([ROW]));
  listImageOwners.mockResolvedValue([{ userId: "user-ada", label: "Ada Lovelace" }]);
});

it("denies a non-teacher without a query", async () => {
  isEffectiveTeacher.mockResolvedValue(false);
  expect(await render()).toContain("Access denied");
  expect(listImages).not.toHaveBeenCalled();
});

describe("the query", () => {
  it("defaults to my images in the store's order", async () => {
    await render();
    expect(listImages).toHaveBeenCalledWith({
      search: undefined,
      createdBy: "user-me",
      paging: { page: 1, pageSize: 20 },
      sort: undefined,
    });
  });

  it("takes the filters, the sort and the page from the URL", async () => {
    await render({ q: " frac ", owner: "all", sort: "-name", page: "2", size: "5" });
    expect(listImages).toHaveBeenCalledWith({
      search: "frac",
      createdBy: undefined,
      paging: { page: 2, pageSize: 5 },
      sort: { key: "name", dir: "desc" },
    });
  });
});

it("names the applied filters and clears them, keeping the sort", async () => {
  expect(text(await render())).toContain("1 image·Owner: mine");
  const html = await render({ q: "frac", owner: "user-ada", sort: "name" });
  expect(text(html)).toContain("1 image·Owner: Ada Lovelace·Search: “frac”·Clear all");
  expect(html).toContain('href="/images?sort=name"');
});

it("shows the image's data without loading a single image", async () => {
  const html = await render();
  expect(html).toContain("australia-map");
  expect(html).toContain("image/png");
  expect(html).toContain("1.4 MB");
  expect(html).toContain("NDLA");
  // No name yet: the owner's user id.
  expect(html).toContain('<span title="user-me">user-me</span>');
  expect(html).toContain('aria-label="View image"');
  expect(html).toContain('aria-label="Select australia-map"');
  expect(html).not.toContain("<img");
  expect(text(html)).toContain("Showing 1–1 of 1");
});

it("tells an empty list from a filter that matches nothing", async () => {
  listImages.mockResolvedValue(unpagedResult([]));
  expect(await render()).toContain("No images yet.");
  const filtered = await render({ q: "nope" });
  expect(filtered).toContain("No images match your filter.");
  expect(filtered).not.toContain("No images yet.");
});

it("shows the notice when the store is unavailable", async () => {
  listImages.mockResolvedValue(undefined);
  expect(await render()).toContain("Images temporarily unavailable");
});
