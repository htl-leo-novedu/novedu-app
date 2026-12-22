"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { BulkImpactResult, BulkImpactSection } from "@/components/list/selection";
import { resolveAppOrigin } from "@/lib/app-origin";
import { deleteCodesAndData } from "@/lib/code-stats-store";
import { type CodeUsingFile, listCodesUsingFiles } from "@/lib/code-store";
import { filesUsing } from "@/lib/file-references";
import {
  createFileForUser,
  type FileServiceResult,
  updateFileForUser,
  validateFileContent,
} from "@/lib/file-service";
import { getActiveFile, isFileKind, softDeleteFiles, validateFileName } from "@/lib/file-store";
import { filePublicUrl } from "@/lib/file-url";
import { invalidateHome } from "@/lib/home-data";
import type { ValidationError, ValidationWarning } from "@/lib/prompt-fragments";
import { requireTeacherUserId } from "@/lib/student-mode";

// Teacher-only server actions for app-hosted YAML files: thin auth + FormData
// shells around the shared validate-then-store pipeline in `lib/file-service.ts`
// (the bearer API route is the other caller). Each gates with the shared
// `requireTeacherUserId()` and revalidates the list; the service VALIDATES the
// YAML before persisting (an invalid file is rejected — saving and validity are
// coupled by design).
//
// A failure is either a plain `message` (auth, name, store) or the structured
// `errors` from the validator (so the UI can show the full, specific list —
// schema field paths, missing variables, fetch failures — not just a generic
// "failed validation").

export type FileActionFailure =
  | { ok: false; message: string }
  | { ok: false; errors: ValidationError[] };

export type SaveFileResult = { ok: true } | FileActionFailure;

// Result of a validate-only action (the standalone "Validate" button): a pass
// carries the non-blocking warnings to surface; a failure reuses the same shape
// as a rejected save (a short message or the full structured error list).
export type ValidateFileResult = { ok: true; warnings: ValidationWarning[] } | FileActionFailure;

// The shared teacher-gate refusal for these file actions — only the verb
// (create/edit/delete) differs between the call sites.
function gateFailure(verb: string): { ok: false; message: string } {
  return { ok: false, message: `Only teachers can ${verb} files.` };
}

// Collapses the service's failure discriminants to the two shapes the forms
// render: the structured validator errors, or a plain message.
function toActionFailure(result: Exclude<FileServiceResult, { ok: true }>): FileActionFailure {
  return result.reason === "validation"
    ? { ok: false, errors: result.errors }
    : { ok: false, message: result.message };
}

/**
 * Creates a new hosted file (version 1) via `createFileForUser`; on success
 * redirects to its edit page. Called directly (not as a form action) so the
 * create form keeps its entered fields on failure.
 */
export async function createFileAction(input: {
  name: string;
  kind: string;
  content: string;
}): Promise<FileActionFailure> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return gateFailure("create");

  const result = await createFileForUser(gate.userId, input);
  if (!result.ok) return toActionFailure(result);

  // The service accepted the name, so the (normalizing) re-validation holds.
  const nameValidation = validateFileName(input.name);
  const name = nameValidation.ok ? nameValidation.name : input.name;
  revalidatePath("/files");
  redirect(`/files/edit/${name}`);
}

/**
 * Saves a new version of an existing file via `updateFileForUser` (which
 * re-validates against the file's stored kind and blocks the save if invalid).
 * Called from the edit form's Save button.
 */
export async function updateFileAction(name: string, content: string): Promise<SaveFileResult> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return gateFailure("edit");

  const result = await updateFileForUser(gate.userId, name, content);
  if (!result.ok) return toActionFailure(result);

  revalidatePath("/files");
  revalidatePath(`/files/edit/${name}`);
  return { ok: true };
}

/**
 * Validates a would-be NEW file WITHOUT storing it — backs the create form's
 * standalone "Validate" button so a teacher can check the YAML without writing a
 * throwaway version. Runs the same preamble as `createFileAction` up to (and
 * including) the YAML validation, but never touches the store. Name uniqueness is
 * NOT checked here — that is enforced only at create time (as before).
 */
export async function validateNewFileAction(input: {
  name: string;
  kind: string;
  content: string;
}): Promise<ValidateFileResult> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return gateFailure("validate");

  const nameValidation = validateFileName(input.name);
  if (!nameValidation.ok) return { ok: false, message: nameValidation.message };
  const name = nameValidation.name;

  if (!isFileKind(input.kind)) {
    return {
      ok: false,
      message: "Choose whether this is a tutor, fragment, quiz, writing or coding file.",
    };
  }
  if (typeof input.content !== "string" || input.content.trim() === "") {
    return { ok: false, message: "The file is empty — add some YAML before validating." };
  }

  const validation = await validateFileContent(name, input.kind, input.content);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  return { ok: true, warnings: validation.warnings };
}

/**
 * Validates a new version of an EXISTING file WITHOUT storing it — backs the edit
 * form's standalone "Validate" button. Mirrors `updateFileAction`'s preamble (the
 * kind is read from the active row, never trusted from the client) but never writes.
 */
export async function validateExistingFileAction(
  name: string,
  content: string,
): Promise<ValidateFileResult> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return gateFailure("validate");

  if (typeof content !== "string" || content.trim() === "") {
    return { ok: false, message: "The file is empty — add some YAML before validating." };
  }

  const active = await getActiveFile(name);
  if (active === undefined) {
    return { ok: false, message: "The file could not be checked right now — try again." };
  }
  if (active === null || !isFileKind(active.kind)) {
    return { ok: false, message: "This file no longer exists. Reload the list." };
  }

  const validation = await validateFileContent(name, active.kind, content);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  return { ok: true, warnings: validation.warnings };
}

/** The uniform shape every list's bulk delete action returns. */
export type DeleteSelectedResult = { ok: true; deleted: number } | { ok: false; message: string };

const USES_UNKNOWN = "It could not be checked what uses these files. Try again.";

async function codesUsingFiles(names: string[]): Promise<CodeUsingFile[] | undefined> {
  const origin = await resolveAppOrigin();
  return listCodesUsingFiles(names.map((name) => filePublicUrl(origin, name)));
}

/**
 * What deleting the selected files does beyond them, for the files list's confirmation
 * dialog: the codes that use them, which are deleted too, and the other uploaded files
 * that build on them, which stay and stop working. The codes come back as the second
 * argument of `deleteSelectedFilesAction`.
 */
export async function filesDeleteImpactAction(names: string[]): Promise<BulkImpactResult> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return gateFailure("delete");

  const [codes, files] = await Promise.all([
    codesUsingFiles(names),
    filesUsing(names, await resolveAppOrigin()),
  ]);
  if (codes === undefined || files === undefined) return { ok: false, message: USES_UNKNOWN };

  const selected = `the selected ${names.length === 1 ? "file" : "files"}`;
  const sections: BulkImpactSection[] = [];
  if (codes.length > 0) {
    const [subject, their] =
      codes.length === 1 ? ["1 code uses", "its"] : [`${codes.length} codes use`, "their"];
    sections.push({
      warning: `${subject} ${selected} and will be deleted too, with ${their} conversations, saved texts, student reports and saved quiz results:`,
      items: codes.map(
        ({ code, note, owner }) => `${note ? `${note} (${code})` : code}, owner: ${owner}`,
      ),
    });
  }
  if (files.length > 0) {
    const subject =
      files.length === 1 ? "1 other YAML file uses" : `${files.length} other YAML files use`;
    sections.push({
      warning: `${subject} ${selected} and will stop working:`,
      items: files.map(({ name, kind, owner }) => `${name} (${kind}), owner: ${owner}`),
    });
  }
  return { ok: true, sections, confirmIds: codes.map(({ code }) => code) };
}

/**
 * Bulk delete behind the files list, the only way to delete a file. Teacher-only.
 * Deletes the codes that use a selected file with all their data, then soft-deletes the
 * files in one transaction (`softDeleteFiles`). Codes go first, so a failure leaves the
 * files listed and the delete safe to repeat.
 *
 * `confirmedCodes` are the codes the teacher saw in the dialog. A code created since
 * then stops the delete: student data is never deleted without having been announced.
 */
export async function deleteSelectedFilesAction(
  names: string[],
  confirmedCodes: string[] = [],
): Promise<DeleteSelectedResult> {
  const gate = await requireTeacherUserId();
  if (!gate.ok) return gateFailure("delete");
  const userId = gate.userId;

  const using = await codesUsingFiles(names);
  if (using === undefined) return { ok: false, message: USES_UNKNOWN };
  const codes = using.map((entry) => entry.code);
  if (codes.some((code) => !confirmedCodes.includes(code))) {
    return {
      ok: false,
      message:
        "Another code uses these files by now. Cancel and select Delete again to see all of them.",
    };
  }

  if (codes.length > 0) {
    const deletedCodes = await deleteCodesAndData(codes);
    if (!deletedCodes.ok) {
      return {
        ok: false,
        message:
          "The codes that use these files could not be deleted completely, so the files were kept. Try again.",
      };
    }
    revalidatePath("/codes");
    invalidateHome(userId);
    revalidatePath("/");
  }

  const result = await softDeleteFiles(names, userId);
  if (!result.ok) {
    return { ok: false, message: "The files could not be deleted. Try again." };
  }

  revalidatePath("/files");
  return { ok: true, deleted: result.deleted };
}
