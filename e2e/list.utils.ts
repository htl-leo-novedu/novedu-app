import { expect, type Page } from "@playwright/test";

// Drives a list page on the shared list (docs/filtered-lists.md): its filter
// panel and its bulk delete.

/** The toolbar's Filters button, which every such list has. */
export const filtersButton = (page: Page) => page.getByRole("button", { name: /^Filters/ });

/** Opens the filter panel. A click that lands before hydration only focuses the button, so click until it is open. */
export async function openFilters(page: Page) {
  await expect(async () => {
    await filtersButton(page).click();
    await expect(filtersButton(page)).toHaveAttribute("aria-expanded", "true", { timeout: 1000 });
  }).toPass();
}

/** Types `term` into the panel's search field and applies the panel with Enter. */
export async function searchList(page: Page, label: string, term: string) {
  await openFilters(page);
  await page.getByRole("searchbox", { name: label }).fill(term);
  await page.keyboard.press("Enter");
  await expect(page.getByText(`Search: “${term}”`)).toBeVisible();
}

/** Deletes the ticked rows through the bulk bar and its dialog, which must say `title` if given. */
export async function deleteTicked(page: Page, title?: string) {
  await page
    .getByRole("region", { name: "Bulk actions" })
    .getByRole("button", { name: "Delete" })
    .click();
  const dialog = page.getByRole("dialog");
  if (title) await expect(dialog).toContainText(title);
  await dialog.getByRole("button", { name: "Delete" }).click();
}

/** Ticks the row named `name`, deletes it through the bulk bar, and waits until it is gone. */
export async function deleteRow(page: Page, name: string) {
  await page.getByRole("checkbox", { name: `Select ${name}` }).check();
  await deleteTicked(page);
  await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
}
