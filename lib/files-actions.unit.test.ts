import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The save actions are thin auth shells around the shared pipeline in
// lib/file-service.ts (covered by file-service.unit.test.ts). These tests pin
// the SHELL for create/update — the teacher gate, the result → form-state
// mapping, the revalidate/redirect wiring — plus the FULL behavior of what
// still lives here: the validate-only actions.
// The store and validator are mocked; the pure name/kind checks stay real.

const mocks = vi.hoisted(() => ({
  requireTeacherUserId: vi.fn(),
  createFile: vi.fn(),
  updateFile: vi.fn(),
  softDeleteFiles: vi.fn(),
  getActiveFile: vi.fn(),
  listCodesUsingFiles: vi.fn(),
  filesUsing: vi.fn(),
  deleteCodesAndData: vi.fn(),
  invalidateHome: vi.fn(),
  loadAndBuildTutorPrompt: vi.fn(),
  loadAndCheckFragmentFile: vi.fn(),
  loadAndCheckQuiz: vi.fn(),
  loadAndCheckWriting: vi.fn(),
  defaultFetcher: vi.fn(),
  resolveAppOrigin: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

vi.mock("@/lib/student-mode", () => ({ requireTeacherUserId: mocks.requireTeacherUserId }));
vi.mock("@/lib/app-origin", () => ({ resolveAppOrigin: mocks.resolveAppOrigin }));
vi.mock("@/lib/tutors", () => ({
  loadAndBuildTutorPrompt: mocks.loadAndBuildTutorPrompt,
}));
vi.mock("@/lib/prompt-fragments", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/prompt-fragments")>()),
  defaultFetcher: mocks.defaultFetcher,
  loadAndCheckFragmentFile: mocks.loadAndCheckFragmentFile,
}));
// file-validators is real, but the quiz/writing loaders import the scheme-gated
// YAML core from `@/lib/tutors` (mocked above to a subset). They are mocked so
// the seam's MAPPING is what's under test here.
vi.mock("@/lib/quiz-validate", () => ({ loadAndCheckQuiz: mocks.loadAndCheckQuiz }));
vi.mock("@/lib/writing-validate", () => ({ loadAndCheckWriting: mocks.loadAndCheckWriting }));
// Keep the REAL validateFileName / isFileKind — they are part of the contract —
// and mock only the storage calls.
vi.mock("@/lib/file-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/file-store")>();
  return {
    ...actual,
    createFile: mocks.createFile,
    updateFile: mocks.updateFile,
    softDeleteFiles: mocks.softDeleteFiles,
    getActiveFile: mocks.getActiveFile,
  };
});
vi.mock("@/lib/code-store", () => ({ listCodesUsingFiles: mocks.listCodesUsingFiles }));
vi.mock("@/lib/file-references", () => ({ filesUsing: mocks.filesUsing }));
// Both pull in @/app/mastra otherwise.
vi.mock("@/lib/code-stats-store", () => ({ deleteCodesAndData: mocks.deleteCodesAndData }));
vi.mock("@/lib/home-data", () => ({ invalidateHome: mocks.invalidateHome }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect }));

import * as actions from "@/lib/files-actions";
import {
  createFileAction,
  deleteSelectedFilesAction,
  filesDeleteImpactAction,
  updateFileAction,
  validateExistingFileAction,
  validateNewFileAction,
} from "@/lib/files-actions";

beforeEach(() => {
  mocks.requireTeacherUserId.mockResolvedValue({ ok: true, userId: "teacher-1" });
  mocks.resolveAppOrigin.mockResolvedValue("http://localhost:3000");
  mocks.loadAndCheckFragmentFile.mockResolvedValue({ ok: true });
  mocks.loadAndCheckQuiz.mockResolvedValue({
    ok: true,
    warnings: [],
    anonymous: true,
    title: null,
  });
  mocks.loadAndCheckWriting.mockResolvedValue({
    ok: true,
    warnings: [],
    anonymous: false,
    title: null,
  });
  mocks.loadAndBuildTutorPrompt.mockResolvedValue({
    ok: true,
    title: "Title",
    description: "Desc",
  });
  mocks.createFile.mockResolvedValue({ ok: true, name: "my-file" });
  mocks.updateFile.mockResolvedValue({ ok: true });
  mocks.softDeleteFiles.mockResolvedValue({ ok: true, deleted: 2 });
  mocks.listCodesUsingFiles.mockResolvedValue([]);
  mocks.filesUsing.mockResolvedValue([]);
  mocks.deleteCodesAndData.mockResolvedValue({ ok: true, deleted: 1 });
  mocks.getActiveFile.mockResolvedValue({ name: "my-file", kind: "fragment", content: "old" });
  mocks.defaultFetcher.mockResolvedValue({
    ok: true,
    status: 200,
    text: async () => "external-yaml",
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const FRAGMENT = { name: "my-file", kind: "fragment", content: "id: f\n" };

describe("createFileAction", () => {
  it("rejects a non-teacher before any work", async () => {
    mocks.requireTeacherUserId.mockResolvedValue({ ok: false });
    const result = await createFileAction(FRAGMENT);
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/teachers/i) });
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("maps a service message failure to the form's message shape", async () => {
    mocks.createFile.mockResolvedValue({ ok: false, reason: "name-taken" });
    const result = await createFileAction(FRAGMENT);
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/already exists/i) });
  });

  it("maps the validator's structured errors to the form's errors shape", async () => {
    mocks.loadAndCheckFragmentFile.mockResolvedValue({
      ok: false,
      errors: [
        { code: "FRAGMENT_FILE_SCHEMA_ERROR", message: "bad", zodIssues: { errors: ["x"] } },
      ],
    });
    const result = await createFileAction(FRAGMENT);
    expect(result).toMatchObject({
      ok: false,
      errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR" }],
    });
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("revalidates and redirects to the edit page on success", async () => {
    await expect(createFileAction(FRAGMENT)).rejects.toThrow("REDIRECT:/files/edit/my-file");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/files");
  });
});

describe("updateFileAction", () => {
  it("rejects a non-teacher before any work", async () => {
    mocks.requireTeacherUserId.mockResolvedValue({ ok: false });
    const result = await updateFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/teachers/i) });
    expect(mocks.updateFile).not.toHaveBeenCalled();
  });

  it("maps a service message failure to the form's message shape", async () => {
    mocks.getActiveFile.mockResolvedValue(null);
    const result = await updateFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/no longer exists/i),
    });
    expect(mocks.updateFile).not.toHaveBeenCalled();
  });

  it("maps validator errors to the form's errors shape", async () => {
    mocks.loadAndCheckFragmentFile.mockResolvedValue({
      ok: false,
      errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR", message: "bad" }],
    });
    const result = await updateFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({ ok: false, errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR" }] });
    expect(mocks.updateFile).not.toHaveBeenCalled();
  });

  it("revalidates on success", async () => {
    const result = await updateFileAction("my-file", "id: f\n");
    expect(result).toEqual({ ok: true });
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/files");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/files/edit/my-file");
  });
});

// The validate-only actions back the standalone "Validate" button: they run the
// SAME preamble + validator as create/update but must NEVER touch the store, and a
// pass carries the non-blocking warnings through to the form.
describe("validateNewFileAction", () => {
  it("returns the validator's warnings on a valid buffer and never stores", async () => {
    mocks.loadAndCheckFragmentFile.mockResolvedValue({
      ok: true,
      warnings: [{ code: "UNDECLARED_VARIABLE", message: "heads up" }],
    });
    const result = await validateNewFileAction(FRAGMENT);
    expect(result).toEqual({
      ok: true,
      warnings: [{ code: "UNDECLARED_VARIABLE", message: "heads up" }],
    });
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("passes the validator's structured errors through and never stores", async () => {
    mocks.loadAndCheckFragmentFile.mockResolvedValue({
      ok: false,
      errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR", message: "bad" }],
    });
    const result = await validateNewFileAction(FRAGMENT);
    expect(result).toMatchObject({ ok: false, errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR" }] });
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("rejects a non-teacher before validating", async () => {
    mocks.requireTeacherUserId.mockResolvedValue({ ok: false });
    const result = await validateNewFileAction(FRAGMENT);
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/teachers/i) });
    expect(mocks.loadAndCheckFragmentFile).not.toHaveBeenCalled();
  });

  it("validates a quiz via loadAndCheckQuiz and never stores", async () => {
    mocks.loadAndCheckQuiz.mockResolvedValue({
      ok: true,
      warnings: [],
      anonymous: true,
      title: null,
    });
    const result = await validateNewFileAction({
      name: "my-quiz",
      kind: "quiz",
      content: "id: q\n",
    });
    expect(result).toEqual({ ok: true, warnings: [] });
    expect(mocks.loadAndCheckQuiz).toHaveBeenCalled();
    expect(mocks.loadAndBuildTutorPrompt).not.toHaveBeenCalled();
    expect(mocks.loadAndCheckFragmentFile).not.toHaveBeenCalled();
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("blocks an invalid quiz with structured errors and never stores", async () => {
    mocks.loadAndCheckQuiz.mockResolvedValue({
      ok: false,
      errors: [{ code: "QUIZ_SCHEMA_ERROR", message: "no questions" }],
      warnings: [],
    });
    const result = await validateNewFileAction({
      name: "my-quiz",
      kind: "quiz",
      content: "id: q\n",
    });
    expect(result).toMatchObject({ ok: false, errors: [{ code: "QUIZ_SCHEMA_ERROR" }] });
    expect(mocks.createFile).not.toHaveBeenCalled();
  });

  it("rejects a malformed name without validating", async () => {
    const result = await validateNewFileAction({ ...FRAGMENT, name: "bad name!" });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/letters/i) });
    expect(mocks.loadAndCheckFragmentFile).not.toHaveBeenCalled();
  });

  it("rejects empty content", async () => {
    const result = await validateNewFileAction({ ...FRAGMENT, content: "   " });
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/empty/i) });
    expect(mocks.loadAndCheckFragmentFile).not.toHaveBeenCalled();
  });
});

// Every export of the "use server" module is a web-reachable endpoint, so a new
// export without the teacher gate must fail here. Each gate runs before its
// arguments are read, so the actions are called without any.
describe("teacher gate on every exported action", () => {
  it("refuses a non-teacher and touches no store, validator, fetcher or navigation", async () => {
    mocks.requireTeacherUserId.mockResolvedValue({ ok: false });
    const exported = Object.values(actions);
    expect(exported.length).toBeGreaterThan(0);
    for (const action of exported) {
      expect(await (action as () => Promise<unknown>)()).toMatchObject({ ok: false });
    }
    expect(mocks.requireTeacherUserId).toHaveBeenCalledTimes(exported.length);
    for (const untouched of [
      mocks.createFile,
      mocks.updateFile,
      mocks.softDeleteFiles,
      mocks.getActiveFile,
      mocks.listCodesUsingFiles,
      mocks.filesUsing,
      mocks.deleteCodesAndData,
      mocks.loadAndBuildTutorPrompt,
      mocks.loadAndCheckFragmentFile,
      mocks.loadAndCheckQuiz,
      mocks.loadAndCheckWriting,
      mocks.defaultFetcher,
      mocks.revalidatePath,
      mocks.redirect,
    ]) {
      expect(untouched).not.toHaveBeenCalled();
    }
  });
});

describe("validateExistingFileAction", () => {
  it("returns warnings on a valid buffer (kind from the active row) and never stores", async () => {
    mocks.loadAndCheckFragmentFile.mockResolvedValue({ ok: true, warnings: [] });
    const result = await validateExistingFileAction("my-file", "id: f\n");
    expect(result).toEqual({ ok: true, warnings: [] });
    expect(mocks.loadAndCheckFragmentFile).toHaveBeenCalled();
    expect(mocks.updateFile).not.toHaveBeenCalled();
  });

  it("passes validator errors through and never stores", async () => {
    mocks.loadAndCheckFragmentFile.mockResolvedValue({
      ok: false,
      errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR", message: "bad" }],
    });
    const result = await validateExistingFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({ ok: false, errors: [{ code: "FRAGMENT_FILE_SCHEMA_ERROR" }] });
    expect(mocks.updateFile).not.toHaveBeenCalled();
  });

  it("rejects a non-teacher before any work", async () => {
    mocks.requireTeacherUserId.mockResolvedValue({ ok: false });
    const result = await validateExistingFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/teachers/i) });
    expect(mocks.getActiveFile).not.toHaveBeenCalled();
  });

  it("rejects empty content", async () => {
    const result = await validateExistingFileAction("my-file", "  ");
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/empty/i) });
    expect(mocks.getActiveFile).not.toHaveBeenCalled();
  });

  it("reports a vanished file", async () => {
    mocks.getActiveFile.mockResolvedValue(null);
    const result = await validateExistingFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/no longer exists/i),
    });
    expect(mocks.loadAndCheckFragmentFile).not.toHaveBeenCalled();
  });

  it("reports a transient lookup failure (DB down)", async () => {
    mocks.getActiveFile.mockResolvedValue(undefined);
    const result = await validateExistingFileAction("my-file", "id: f\n");
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/try again/i) });
    expect(mocks.loadAndCheckFragmentFile).not.toHaveBeenCalled();
  });
});

const USING = [
  { code: "aaaaaaaaaa", note: "Class 3A", owner: "Ada Lovelace" },
  { code: "bbbbbbbbbb", note: "", owner: "user-2" },
];

describe("filesDeleteImpactAction", () => {
  it("asks for the files' own URLs and has nothing to say when nothing uses them", async () => {
    await expect(filesDeleteImpactAction(["a", "b"])).resolves.toEqual({
      ok: true,
      sections: [],
      confirmIds: [],
    });
    expect(mocks.filesUsing).toHaveBeenCalledWith(["a", "b"], "http://localhost:3000");
    expect(mocks.listCodesUsingFiles).toHaveBeenCalledWith([
      "http://localhost:3000/api/files/a",
      "http://localhost:3000/api/files/b",
    ]);
  });

  it("names every code with its note and owner, and what is lost with it", async () => {
    mocks.listCodesUsingFiles.mockResolvedValue(USING);
    await expect(filesDeleteImpactAction(["a"])).resolves.toEqual({
      ok: true,
      sections: [
        {
          warning: expect.stringMatching(/^2 codes use the selected file .*conversations/),
          items: ["Class 3A (aaaaaaaaaa), owner: Ada Lovelace", "bbbbbbbbbb, owner: user-2"],
        },
      ],
      confirmIds: ["aaaaaaaaaa", "bbbbbbbbbb"],
    });
  });

  it("names the other files that build on them, which nothing deletes", async () => {
    mocks.filesUsing.mockResolvedValue([{ name: "my-tutor", kind: "tutor", owner: "Ada" }]);
    await expect(filesDeleteImpactAction(["a", "b"])).resolves.toEqual({
      ok: true,
      sections: [
        {
          warning: "1 other YAML file uses the selected files and will stop working:",
          items: ["my-tutor (tutor), owner: Ada"],
        },
      ],
      confirmIds: [],
    });
  });

  it("fails when the codes or the files can't be read", async () => {
    mocks.listCodesUsingFiles.mockResolvedValueOnce(undefined);
    await expect(filesDeleteImpactAction(["a"])).resolves.toMatchObject({ ok: false });
    mocks.filesUsing.mockResolvedValue(undefined);
    await expect(filesDeleteImpactAction(["a"])).resolves.toMatchObject({ ok: false });
  });
});

// The list's bulk delete — the only delete path: the
// teacher gate, the codes that go along, the `softDeleteFiles` store primitive, and the
// list revalidation.
describe("deleteSelectedFilesAction", () => {
  it("rejects a non-teacher and never touches the store", async () => {
    mocks.requireTeacherUserId.mockResolvedValue({ ok: false });
    const result = await deleteSelectedFilesAction(["a", "b"]);
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/teachers/i) });
    expect(mocks.softDeleteFiles).not.toHaveBeenCalled();
  });

  it("deletes the selection with the session user id and revalidates", async () => {
    mocks.softDeleteFiles.mockResolvedValue({ ok: true, deleted: 2 });
    const result = await deleteSelectedFilesAction(["a", "b"]);
    expect(result).toEqual({ ok: true, deleted: 2 });
    expect(mocks.softDeleteFiles).toHaveBeenCalledWith(["a", "b"], "teacher-1");
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/files");
  });

  it("deletes the confirmed codes before the files", async () => {
    mocks.listCodesUsingFiles.mockResolvedValue(USING);
    const result = await deleteSelectedFilesAction(["a", "b"], ["aaaaaaaaaa", "bbbbbbbbbb"]);
    expect(result).toEqual({ ok: true, deleted: 2 });
    expect(mocks.deleteCodesAndData).toHaveBeenCalledWith(["aaaaaaaaaa", "bbbbbbbbbb"]);
    expect(mocks.deleteCodesAndData.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.softDeleteFiles.mock.invocationCallOrder[0] as number,
    );
    expect(mocks.revalidatePath).toHaveBeenCalledWith("/codes");
    expect(mocks.invalidateHome).toHaveBeenCalledWith("teacher-1");
  });

  it("deletes nothing when a code uses the files that the teacher was not shown", async () => {
    mocks.listCodesUsingFiles.mockResolvedValue(USING);
    for (const confirmed of [undefined, ["aaaaaaaaaa"]]) {
      const result = await deleteSelectedFilesAction(["a"], confirmed);
      expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/another code/i) });
    }
    expect(mocks.deleteCodesAndData).not.toHaveBeenCalled();
    expect(mocks.softDeleteFiles).not.toHaveBeenCalled();
  });

  it("keeps the files when the codes can't be read or deleted", async () => {
    mocks.listCodesUsingFiles.mockResolvedValueOnce(undefined).mockResolvedValueOnce(USING);
    mocks.deleteCodesAndData.mockResolvedValue({ ok: false, deleted: 0 });
    const confirmed = ["aaaaaaaaaa", "bbbbbbbbbb"];
    expect(await deleteSelectedFilesAction(["a"], confirmed)).toMatchObject({ ok: false });
    expect(await deleteSelectedFilesAction(["a"], confirmed)).toMatchObject({ ok: false });
    expect(mocks.softDeleteFiles).not.toHaveBeenCalled();
  });

  it("maps a store failure to a retry message", async () => {
    mocks.softDeleteFiles.mockResolvedValue({ ok: false, deleted: 0 });
    const result = await deleteSelectedFilesAction(["a", "b"]);
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringMatching(/could not be deleted/i),
    });
  });
});
