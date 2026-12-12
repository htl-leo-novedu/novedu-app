import { expect, test } from "@playwright/test";
import { TEACHER_STORAGE_STATE } from "./auth.constants";
import { filtersButton, openFilters } from "./list.utils";
import { watchErrors } from "./page.utils";

// Every teacher list (`docs/filtered-lists.md`) opens without errors on a desktop and on a
// phone, with its filter panel. `search` widens each list to all rows, so that real rows
// render when the database has some.

test.use({ storageState: TEACHER_STORAGE_STATE });

const LISTS = [
  { path: "/codes", search: "?owner=all", count: /^\d+ codes?$/ },
  { path: "/files", search: "?owner=all", count: /^\d+ files?$/ },
  { path: "/images", search: "?owner=all", count: /^\d+ images?$/ },
  { path: "/reports", search: "?mine=0&status=all", count: /^\d+ reports?$/ },
];

for (const { path, search, count } of LISTS) {
  test(`${path} opens without errors, on a desktop and a phone`, async ({ page }) => {
    const errors = watchErrors(page);
    await page.goto(path + search);
    await expect(page.getByText(count)).toBeVisible();
    await openFilters(page);
    await expect(page.getByRole("form", { name: "Filters" })).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(page.getByText(count)).toBeVisible();
    await expect(filtersButton(page)).toBeVisible();
    await expect(page.getByRole("button", { name: "Sort", exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
}
