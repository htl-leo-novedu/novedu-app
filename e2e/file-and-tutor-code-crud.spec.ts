import { expect, type Page, test } from "@playwright/test";
import { unixSecondsToDatetimeLocal } from "../lib/datetime-local";
import { mintSessionToken } from "./api-auth.utils";
import { TEACHER_STORAGE_STATE } from "./auth.constants";
import { mintCode, VALID_CODING_URL, VALID_TUTOR_URL } from "./code.utils";
import { deleteRow, deleteTicked, openFilters, searchList } from "./list.utils";
import { setEditorContent } from "./page.utils";

// @live end-to-end CRUD over BOTH a hosted YAML file and a tutor link ("tutor
// code"), as a teacher, against the real database. Tagged @live-db, so CI runs it
// against its Postgres container. The tutor link shares the canonical fixture
// tutor YAML (VALID_TUTOR_URL → the local fixtures server's test-tutor.yaml).
// Covers the DB-side filtering (?q=) on both list pages.

test.use({ storageState: TEACHER_STORAGE_STATE });

const FRAGMENT_V1 = `id: e2e_crud_fragments
fragments:
  - id: greeting
    version: 1
    content: "Hello from version one"
`;
const FRAGMENT_V2 = `id: e2e_crud_fragments
fragments:
  - id: greeting
    version: 2
    content: "Hello from version two"
`;

// The raw-YAML GET is teacher-bearer only (the CLI's channel), never the
// browser's cookie session — so read a file the way `novedu-cli` does.
async function getRawFile(page: Page, path: string) {
  const token = await mintSessionToken({ teacher: true });
  return page.request.get(path, { headers: { authorization: `Bearer ${token}` } });
}

test("CRUD on a hosted file and a tutor link, with DB-side filtering", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  // =========================================================================
  // FILE — create
  // =========================================================================
  const fileName = `e2e-crud-${Date.now()}`;
  const fileUrl = `/api/files/${fileName}`;
  await page.goto("/files/new");
  await page.getByLabel(/Name/).fill(fileName);
  await page.getByLabel("Kind").selectOption("fragment");
  await setEditorContent(page, FRAGMENT_V1);
  await page.getByRole("button", { name: "Validate & create" }).click();
  await expect(page).toHaveURL(new RegExp(`/files/edit/${fileName}$`));

  // FILE — read: it is in the list and filterable IN THE DB (Apply → ?q=).
  await page.goto("/files");
  await searchList(page, "Search files", fileName);
  await expect(page).toHaveURL(/[?&]q=/);
  const fileRow = page.getByRole("row").filter({ hasText: fileName });
  await expect(fileRow).toHaveCount(1);
  await expect(fileRow.getByRole("cell", { name: "fragment", exact: true })).toBeVisible();

  // A non-matching filter returns nothing.
  await searchList(page, "Search files", "no-such-file-xyz");
  await expect(page.getByText("No files match your filter.")).toBeVisible();

  // FILE — update: edit to v2, the raw GET then serves v2.
  await searchList(page, "Search files", fileName);
  await page
    .getByRole("row")
    .filter({ hasText: fileName })
    .getByRole("link", { name: "Edit file" })
    .click();
  await expect(page.locator(".cm-content")).toContainText("Hello from version one");
  await setEditorContent(page, FRAGMENT_V2);
  // Ctrl/⌘+S from inside the editor = "Validate & save" (lib/keyboard-shortcuts.ts).
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByText("Saved")).toBeVisible();
  const fileRes = await getRawFile(page, fileUrl);
  expect(await fileRes.text()).toContain("Hello from version two");

  // FILE — delete, through the bulk bar: the files list has no per-row delete. The
  // dialog names the code that uses the file, and the code goes with it.
  const usingNote = `e2e uses ${fileName}`;
  const usingCode = await mintCode({
    file: new URL(fileUrl, page.url()).href,
    note: usingNote,
  });
  await page.goto("/files");
  await searchList(page, "Search files", fileName);
  await page.getByRole("checkbox", { name: `Select ${fileName}` }).check();
  await deleteTicked(page, `${usingNote} (${usingCode})`);
  await expect(page.getByRole("row").filter({ hasText: fileName })).toHaveCount(0);
  expect((await getRawFile(page, fileUrl)).status()).toBe(404);
  await page.goto("/codes?owner=all");
  await searchList(page, "Search codes", usingCode);
  await expect(page.getByText("No codes match your filter.")).toBeVisible();

  // =========================================================================
  // TUTOR LINK — create (sharing the fixture tutor YAML, VALID_TUTOR_URL)
  // =========================================================================
  const note = `e2e tutor link ${Date.now()}`;
  const now = Math.floor(Date.now() / 1000);
  await page.goto("/codes/new");
  await page.getByLabel("Activity YAML URL").fill(VALID_TUTOR_URL);
  await page.getByLabel(/Note/).fill(note);
  // Leaving the URL field read the activity's own LLM (display only; the fixture
  // names just a model, so the default provider and no pinned reasoning).
  await expect(page.getByText("OpenRouter · test-model · provider default")).toBeVisible();
  await page.getByLabel(/Available from/).fill(unixSecondsToDatetimeLocal(now - 3600));
  await page.getByLabel(/Available until/).fill(unixSecondsToDatetimeLocal(now + 3600));
  // The LLM override: a quick pick + Apply fills both free-text fields at once.
  await page
    .getByLabel("LLM quick pick", { exact: true })
    .selectOption("OpenRouter · GPT-6 Luna (medium)");
  await page.getByRole("button", { name: "Apply LLM quick pick" }).click();
  await expect(page.getByLabel(/LLM provider override/)).toHaveValue("OpenRouter");
  await page.getByRole("button", { name: "Create code" }).click();

  // Lands on the new code's edit page, which shows the shareable chat URL.
  await expect(page).toHaveURL(/\/codes\/edit\/[a-z0-9]{10}$/, { timeout: 60_000 });
  const link = page.getByLabel("Share link", { exact: true });
  await expect(link).toBeVisible();
  const linkValue = await link.inputValue();
  expect(linkValue).toMatch(/^http:\/\/localhost:3000\/[a-z0-9]{10}$/);

  // The stored override pair round-trips into the edit form.
  await expect(page.getByLabel(/LLM provider override/)).toHaveValue("OpenRouter");
  await expect(page.getByLabel(/LLM model override/)).toHaveValue("openai/gpt-6-luna");

  // TUTOR LINK — stats detail: opening /codes/<code> renders ConversationStats,
  // which runs getCodeStats' RAW SQL (the `LEFT JOIN novedu_user` + `GROUP BY
  // un.name` added for name resolution — untyped, so unit tests can't catch
  // a malformed query). A freshly created code has no conversations, so the page
  // must show the empty state — NOT the "stats temporarily unavailable" notice that
  // getCodeStats returns when the query throws — which proves the join is valid SQL.
  const codeId = linkValue.split("/").pop() as string;
  await page.goto(`/codes/${codeId}`);
  await expect(
    page.getByText(/a conversation counts once a student sends at least one message/i),
  ).toBeVisible();
  await expect(page.getByText(/Stats temporarily unavailable/i)).toHaveCount(0);
  // The detail chrome surfaces the code's LLM override.
  await expect(page.getByText(/LLM override:/)).toBeVisible();

  // TUTOR LINK — update: change the note (the URL field is read-only) and CLEAR
  // the LLM override (editable in edit mode, cleared as a whole pair).
  await page.goto(`/codes/edit/${codeId}`);
  await expect(page.getByLabel(/Activity YAML URL/)).toHaveAttribute("readonly", "");
  // The edit form reads the frozen URL's LLM on open.
  await expect(page.getByText("OpenRouter · test-model · provider default")).toBeVisible();
  const editedNote = `${note} edited`;
  await page.getByLabel(/Note/).fill(editedNote);
  await page.getByRole("button", { name: "Clear LLM override" }).click();
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByText("Saved")).toBeVisible();

  // The cleared override is gone from the form and the detail chrome.
  await page.reload();
  await expect(page.getByLabel(/LLM provider override/)).toHaveValue("");
  await expect(page.getByLabel(/LLM model override/)).toHaveValue("");
  await page.goto(`/codes/${codeId}`);
  await expect(page.getByText(/LLM override:/)).toHaveCount(0);

  // TUTOR LINK — read: the edited note is findable via the DB-side filter.
  await page.goto("/codes");
  await searchList(page, "Search codes", editedNote);
  await expect(page).toHaveURL(/[?&]q=/);
  await expect(page.getByRole("row").filter({ hasText: editedNote })).toHaveCount(1);

  // TUTOR LINK — open: the chat opens within the window.
  await page.goto(linkValue);
  await expect(page.getByTestId("chat-input")).toBeVisible({ timeout: 60_000 });

  // TUTOR LINK — delete, through the bulk bar: the codes list has no per-row delete.
  await page.goto("/codes");
  await searchList(page, "Search codes", editedNote);
  await deleteRow(page, editedNote);
});

// CODING CODE — creating a CODING code lands on the same edit screen as any other
// module and shows the same `/<code>` share-link result: a coding code is a regular
// activity URL (the student visits it, signs in, and mints their personal API key).
// The URL must point at a VALID coding YAML: coding has a strict authoring gate, so a
// non-coding file (e.g. a tutor URL) would be rejected with a CODING_SCHEMA_ERROR
// before the code is created.
test("creating a coding code shows the share link like every other module", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const note = `e2e coding ${Date.now()}`;
  await page.goto("/codes/new");
  await page.getByLabel("Activity", { exact: true }).selectOption("coding");
  await page.getByLabel("Activity YAML URL").fill(VALID_CODING_URL);
  await page.getByLabel(/Note/).fill(note);
  await page.getByRole("button", { name: "Create code" }).click();

  // Lands on the new code's edit screen.
  await expect(page).toHaveURL(/\/codes\/edit\/[a-z0-9]{10}$/, { timeout: 60_000 });

  // The share-link box is shown, exactly like tutor/quiz/writing…
  await expect(page.getByLabel("Share link", { exact: true })).toBeVisible();
  // …and the connection steps are NOT — those live on the student page
  // and the teacher detail page, keyed to the visitor's personal key.
  await expect(page.getByRole("button", { name: "Copy activity command" })).toHaveCount(0);
});

// Multi-delete end-to-end: tick several rows and remove them all in ONE action. Files only — no LLM
// — so it runs in CI against the SQL container.
test("the files list finds my files, widens to all owners and multi-deletes", {
  tag: ["@live", "@live-db"],
}, async ({ page }) => {
  const stamp = Date.now();
  const prefix = `e2e-multi-${stamp}`;
  const names = [`${prefix}-a`, `${prefix}-b`];
  const fragmentYaml = (id: string) =>
    `id: ${id}\nfragments:\n  - id: greeting\n    version: 1\n    content: "Hi"\n`;

  // Create two hosted fragment files (distinct YAML ids).
  for (const [i, name] of names.entries()) {
    await page.goto("/files/new");
    await page.getByLabel(/Name/).fill(name);
    await page.getByLabel("Kind").selectOption("fragment");
    await setEditorContent(page, fragmentYaml(`e2e_multi_${stamp}_${i}`));
    await page.getByRole("button", { name: "Validate & create" }).click();
    await expect(page).toHaveURL(new RegExp(`/files/edit/${name}$`));
  }

  // A tutor that uses the first one as its fragment library, by a relative reference.
  const tutorName = `${prefix}-tutor`;
  await page.goto("/files/new");
  await page.getByLabel(/Name/).fill(tutorName);
  await page.getByLabel("Kind").selectOption("tutor");
  await setEditorContent(
    page,
    `id: e2e_multi_tutor
name: E2E tutor
description: Uses a fragment library
llm:
  model: test-model
prompt:
  fragment_files:
    - id: lib
      url: ./${names[0]}
  tutor_instructions: |
    {{fragment "lib.greeting"}}
`,
  );
  await page.getByRole("button", { name: "Validate & create" }).click();
  await expect(page).toHaveURL(new RegExp(`/files/edit/${tutorName}$`));

  // Both are listed under the shared prefix.
  await page.goto("/files");
  await searchList(page, "Search files", prefix);
  for (const name of names) {
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(1);
  }

  // I wrote both files, so the default view (my own) has them. Widening to every owner is
  // the panel's job; paging, sorting and "Clear all" are the shared list's
  // (`e2e/codes-list.spec.ts`).
  await expect(page.getByText(/Owner: mine/)).toBeVisible();
  await openFilters(page);
  await page.getByRole("button", { name: "All owners" }).click();
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText(/Owner: all owners/)).toBeVisible();
  for (const name of names) {
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(1);
  }

  // Tick the two specific rows, then delete them both in ONE action; the dialog names
  // the count and the tutor that is left without its library.
  for (const name of names) {
    await page.getByRole("checkbox", { name: `Select ${name}` }).check();
  }
  await page
    .getByRole("region", { name: "Bulk actions" })
    .getByRole("button", { name: "Delete" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Delete 2 files?");
  await expect(dialog.getByRole("listitem")).toContainText(`${tutorName} (tutor)`);
  await dialog.getByRole("button", { name: "Delete" }).click();

  // Both rows are gone and neither file is served any more; the tutor stays.
  await expect(page.getByRole("row").filter({ hasText: tutorName })).toHaveCount(1);
  for (const name of names) {
    await expect(page.getByRole("row").filter({ hasText: name })).toHaveCount(0);
    expect((await getRawFile(page, `/api/files/${name}`)).status()).toBe(404);
  }
});
