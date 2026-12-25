import ts from "typescript";
import { expect, it } from "vitest";
import { readModule, sourceFiles } from "@/tests/import-graph";

// Every export of a `"use server"` module is a public endpoint: anyone can POST to
// it with any arguments. Like api-surface.unit.test.ts does for routes, this table names
// the gate each action must call (directly or through a helper in its own file),
// so a new action cannot land without one, and an existing one cannot lose it.
// Whether the gate runs BEFORE the action's effect is each action's unit test.
//
// The gates: `requireTeacherUserId` / `requireEffectiveTeacher` for teacher work
// (lib/student-mode.ts, never `requireTeacher`: tests/unit/teacher-gate.unit.test.ts);
// `verifyStudentActivity` / `verifyAndLoadQuestion` / `verifyAndLoadQuiz` /
// `verifyThreadToken` for a student inside an activity (code row + thread token,
// docs/codes.md), or `checkCode` alone where the action touches no thread and no
// content (a technical problem report); `getSession` for the caller's own data.

type Gate = string | { none: string };

const ACTIONS: Record<string, Gate> = {
  "lib/achievement-actions.ts#markAchievementsSeen": "getSession",
  "lib/auth-actions.ts#signOutAction": { none: "ends the caller's own session" },
  "lib/code-actions.ts#createCodeAction": "requireTeacherUserId",
  "lib/code-actions.ts#readActivityLlmAction": "requireTeacherUserId",
  "lib/code-actions.ts#deleteSelectedCodesAction": "requireTeacherUserId",
  "lib/code-actions.ts#updateCodeAction": "requireTeacherUserId",
  "lib/code-stats-actions.ts#loadConversationTranscript": "requireEffectiveTeacher",
  "lib/coding-key-actions.ts#mintCodingKeyAction": "requireTeacherUserId",
  "lib/device-actions.ts#deviceApproveAction": "getSession",
  "lib/device-actions.ts#deviceDenyAction": "getSession",
  "lib/files-actions.ts#createFileAction": "requireTeacherUserId",
  "lib/files-actions.ts#updateFileAction": "requireTeacherUserId",
  "lib/files-actions.ts#validateNewFileAction": "requireTeacherUserId",
  "lib/files-actions.ts#validateExistingFileAction": "requireTeacherUserId",
  "lib/files-actions.ts#filesDeleteImpactAction": "requireTeacherUserId",
  "lib/files-actions.ts#deleteSelectedFilesAction": "requireTeacherUserId",
  "lib/images-actions.ts#uploadImage": "requireTeacherUserId",
  "lib/images-actions.ts#deleteSelectedImagesAction": "requireTeacherUserId",
  "lib/media-actions.ts#fetchMediaAudio": "getSession",
  "lib/media-actions.ts#retryMediaAction": "getSession",
  "lib/media-actions.ts#deleteSelectedMedia": "getSession",
  "lib/moodle-actions.ts#confirmMoodleLink": "getSession",
  "lib/moodle-actions.ts#declineMoodleLink": "getSession",
  "lib/moodle-actions.ts#handInToMoodle": "verifyAndLoadQuiz",
  "lib/moodle-actions.ts#unlinkMoodleAccount": "getSession",
  "lib/quiz-audio-actions.ts#loadQuizAudio": "verifyStudentActivity",
  "lib/quiz-preview-actions.ts#loadPreviewAudio": "requireTeacherUserId",
  "lib/quiz-preview-actions.ts#generatePreviewAudio": "requireTeacherUserId",
  "lib/quiz-preview-actions.ts#deletePreviewAudio": "requireTeacherUserId",
  "lib/quiz-actions.ts#submitAnswer": "verifyAndLoadQuestion",
  "lib/quiz-actions.ts#startDiscussion": "verifyAndLoadQuestion",
  "lib/quiz-actions.ts#saveQuizResult": "verifyAndLoadQuiz",
  "lib/report-actions.ts#submitChatReport": "verifyThreadToken",
  "lib/report-actions.ts#submitProblemReport": "checkCode",
  "lib/report-actions.ts#submitQuizReport": "verifyAndLoadQuestion",
  "lib/report-actions.ts#markSelectedReportsResolvedAction": "requireTeacherUserId",
  "lib/report-actions.ts#reopenSelectedReportsAction": "requireTeacherUserId",
  "lib/report-actions.ts#deleteSelectedReportsAction": "requireTeacherUserId",
  "lib/robot/server/actions.ts#robotStep": "verifyStudentActivity",
  // Entering needs the REAL role: requireEffectiveTeacher fails once in student mode.
  "lib/student-mode-actions.ts#enterStudentModeAction": "requireTeacher",
  "lib/student-mode-actions.ts#exitStudentModeAction": { none: "clears the mode cookie" },
  "lib/theme-actions.ts#setThemeAction": { none: "sets a display cookie" },
  "lib/tutor-actions.ts#startNewTutorThread": "verifyStudentActivity",
  "lib/tutor-actions.ts#resumeTutorThread": "verifyThreadToken",
  "lib/tutor-actions.ts#listTutorThreads": "verifyStudentActivity",
  "lib/tutor-actions.ts#openTutorThread": "verifyStudentActivity",
  "lib/user-settings-actions.ts#updateUserSettings": "getSession",
  "lib/user-settings-actions.ts#deleteMyQuizResults": "getSession",
  "lib/writing-actions.ts#saveWriting": "verifyStudentActivity",
};

const isExported = (node: ts.Node) =>
  ts.canHaveModifiers(node) &&
  (ts.getModifiers(node) ?? []).some((m) => m.kind === ts.SyntaxKind.ExportKeyword);

/** Each exported function of a module with every call it reaches in its own file. */
function exportedCalls(source: ts.SourceFile): Map<string, Set<string>> {
  const locals = new Map<string, ts.Node>();
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      locals.set(statement.name.text, statement);
    }
    if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.initializer) locals.set(d.name.text, d.initializer);
      }
    }
  }
  const reach = (node: ts.Node, calls: Set<string>) => {
    const visit = (n: ts.Node) => {
      if (ts.isCallExpression(n)) {
        const name = n.expression.getText(source);
        const local = locals.get(name);
        if (!calls.has(name) && local) {
          calls.add(name);
          reach(local, calls);
        }
        calls.add(name);
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
    return calls;
  };
  const exports = new Map<string, Set<string>>();
  for (const statement of source.statements) {
    if (!isExported(statement)) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      exports.set(statement.name.text, reach(statement, new Set()));
    } else if (ts.isVariableStatement(statement)) {
      for (const d of statement.declarationList.declarations) {
        exports.set(
          d.name.getText(source),
          d.initializer ? reach(d.initializer, new Set()) : new Set(),
        );
      }
    }
  }
  return exports;
}

const actionModules = sourceFiles("app", "lib", "components")
  .map((rel) => ({
    rel,
    source: ts.createSourceFile(rel, readModule(rel), ts.ScriptTarget.Latest, true),
  }))
  .filter(({ source }) => {
    const first = source.statements[0];
    return (
      first !== undefined &&
      ts.isExpressionStatement(first) &&
      ts.isStringLiteral(first.expression) &&
      first.expression.text === "use server"
    );
  });
const found = new Map(
  actionModules.flatMap(({ rel, source }) =>
    [...exportedCalls(source)].map(([name, calls]): [string, Set<string>] => [
      `${rel}#${name}`,
      calls,
    ]),
  ),
);

it("guard: every server action is listed with its gate", () => {
  expect([...found.keys()].sort()).toEqual(Object.keys(ACTIONS).sort());
});

it.each(Object.entries(ACTIONS).filter(([, gate]) => typeof gate === "string"))(
  "guard: %s calls %s",
  (action, gate) => {
    expect([...(found.get(action) ?? [])]).toContain(gate);
  },
);

it("guard: `use server` appears only as a module's first statement", () => {
  const inline = sourceFiles("app", "lib", "components").filter(
    (rel) =>
      !actionModules.some((m) => m.rel === rel) && /^\s*["']use server["']/m.test(readModule(rel)),
  );
  expect(inline).toEqual([]);
});
