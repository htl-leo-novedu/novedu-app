import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => import("@/tests/mocks/next-link"));

import { ListPager } from "./list-pager";

// The list's pager: the range label, and links that keep the filter and exist
// only where there is a page to go to.

const pager = (page: number, total: number, rowCount = 20) =>
  renderToStaticMarkup(
    <ListPager
      pathname="/codes"
      params={{ q: "x", page: "99" }}
      result={{ page, pageSize: 20, total }}
      rowCount={rowCount}
    />,
  );

describe("ListPager", () => {
  it("links only Next on the first page, with the filter kept", () => {
    const html = pager(1, 45);
    expect(html).toContain("Showing 1–20 of 45");
    expect(html).toMatch(/href="\/codes\?q=x&amp;page=2"/);
    expect(html.match(/href=/g)).toHaveLength(1);
    expect(html).toContain('aria-disabled="true"');
  });

  it("links only Previous on the last page, from the effective page, not the URL's", () => {
    const html = pager(3, 45, 5);
    expect(html).toContain("Showing 41–45 of 45");
    expect(html).toMatch(/href="\/codes\?q=x&amp;page=2"/);
    expect(html.match(/href=/g)).toHaveLength(1);
  });

  it("keeps only the range label when everything fits on one page", () => {
    const html = pager(1, 3, 3);
    expect(html).toContain("Showing 1–3 of 3");
    expect(html).not.toContain("href=");
  });

  it("renders nothing for an empty list, or a total whose rows are gone", () => {
    expect(pager(1, 0, 0)).toBe("");
    expect(pager(2, 21, 0)).toBe("");
  });
});
