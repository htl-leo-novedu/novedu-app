import { expect, test } from "@playwright/test";
import { TEACHER_STORAGE_STATE } from "./auth.constants";
import { setEditorContent } from "./page.utils";

// End-to-end coverage for the YAML File hosting feature: the create form keeps
// its fields across a rejected save, which only a real server action shows
// (hermetic, runs in CI). The Validate button's wiring is a component test
// (tests/component/file-forms.browser.test.tsx), and the per-kind validators
// are unit-tested. The full
// create → list → update → delete cycle is `@live` and lives in
// `file-and-tutor-code-crud.spec.ts` (which also covers the tutor-link CRUD).
// The authorization gate — /files denied for a student, the nav entry hidden —
// is asserted once for every teacher-only surface in `permissions.spec.ts`.

test.describe("as a teacher", () => {
  test.use({ storageState: TEACHER_STORAGE_STATE });

  // Hermetic: a fragment with invalid YAML fails validation locally (no DB, no
  // network), so this verifies the create form keeps the entered name and kind
  // when the save is rejected — React resets uncontrolled form fields after an
  // action, so they must be controlled.
  test("a rejected create keeps the entered name and kind", async ({ page }) => {
    await page.goto("/files/new");
    await page.getByLabel(/Name/).fill("keep-this-name");
    await page.getByLabel("Kind").selectOption("fragment");
    await setEditorContent(page, "id: incomplete\nfragments: []\n");
    // Ctrl/⌘+S from inside the editor submits like "Validate & create"
    // (lib/keyboard-shortcuts.ts).
    await page.keyboard.press("ControlOrMeta+s");

    // The detailed validator errors are shown (not just a generic message)…
    await expect(page.getByRole("heading", { name: /Validation failed/ })).toBeVisible();
    await expect(page.getByText("FRAGMENT_FILE_SCHEMA_ERROR")).toBeVisible();
    // …and the entered name and kind are preserved across the rejected submit.
    await expect(page.getByLabel(/Name/)).toHaveValue("keep-this-name");
    await expect(page.getByLabel("Kind")).toHaveValue("fragment");
  });
});
