import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";

// The owner filter's choices (`docs/filtered-lists.md`, "The owner filter"): every other
// teacher of the list, never myself twice, and a URL's unknown owner as an option of its
// own, so the control never disagrees with the filter the query applies.

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));

import { FilterPanel } from "./filter-panel";
import { appliedOwner, OwnerFilterGroup } from "./owner";

const OWNERS = [
  { userId: "u-me", label: "Me Myself" },
  { userId: "u-ada", label: "Ada Lovelace" },
];

function options(value: string) {
  const html = renderToStaticMarkup(
    <FilterPanel
      id="filters"
      pathname="/files"
      params={{}}
      applied={{ owner: appliedOwner(value, "u-me") }}
      search={null}
      onClose={() => {}}
    >
      <OwnerFilterGroup value={value} owners={OWNERS} currentUserId="u-me" />
    </FilterPanel>,
  );
  return [...html.matchAll(/<option[^>]*>(.*?)<\/option>/g)].map((option) => option[1]);
}

it("offers the other owners, and an unknown one the URL names", () => {
  expect(options("")).toEqual(["Other owner…", "Ada Lovelace"]);
  expect(options("all")).toEqual(["Other owner…", "Ada Lovelace"]);
  expect(options("gone")).toEqual(["Other owner…", "Ada Lovelace", "gone"]);
});
