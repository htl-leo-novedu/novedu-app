import type { RequestContext } from "@mastra/core/request-context";
import type { ReactNode } from "react";
import type { CodeModule } from "@/lib/code-modules/types";
import type { CodeEntry } from "@/lib/code-store";
import type { FileKind } from "@/lib/file-name";
import { type FileValidationResult, fileValidators } from "@/lib/file-validators";
import type { Fetcher } from "@/lib/prompt-fragments";
import { robotModule } from "@/lib/robot/server/module";
import { codingModule } from "./coding";
import { quizModule } from "./quiz";
import { tutorModule } from "./tutor";
import { writingModule } from "./writing";

// Layer 3 of the codes architecture: the registry of shareable activities. Each
// descriptor references a `fileKind` (which Layer-2 validator to reuse — never
// redefining validation) and supplies only what is genuinely activity-specific: the
// runtime agent + RequestContext and the teacher's per-code detail body
// (`renderDetail`, on /codes/[code]). Create-time validation is NOT per-descriptor:
// it is DERIVED from `fileKind` by `validateCodeFile`. Every module's create/edit
// screen shows the same `ShareLinkResult` (the `/<code>` share link) — there is no
// per-module override. STUDENT rendering is NOT a registry seam — it is a thin
// `switch` in app/[code]/page.tsx that delegates to each module's own server
// component. Descriptors keep React/JSX out of this server-only registry by calling
// server components as plain functions (returning ReactNode), never as JSX.
//
// Adding a module: the full seam list is the "adding a module" checklist in
// docs/codes.md. Create validation and the share-link result come for free from
// `fileKind`/the shared default; the GENERIC flow (the code store, the chat route,
// attribution) dispatches by `module`/`fileKind` and stays untouched. A pure library
// kind (e.g. `fragment`) adds only a Layer-2 validator and no entry here.
//
// SERVER-ONLY. Never import from client components (use lib/code-modules/types
// for the client-safe module union + labels).

export interface CodeModuleRuntime {
  /** The single Mastra agent this module's runtime branch runs (the grader is never here). */
  agentId: string;
  /**
   * Builds the per-request RequestContext (system prompt + model the agent reads)
   * from the code row, loading the activity YAML as needed. A load failure returns
   * a status + message the chat route forwards verbatim.
   */
  buildRequestContext(
    entry: CodeEntry,
  ): Promise<
    { ok: true; context: RequestContext } | { ok: false; status: number; message: string }
  >;
}

export interface CodeModuleDef {
  /**
   * Which Layer-2 validator this module reuses. Create-time validation is derived
   * from it by `validateCodeFile` — there is no per-descriptor validate function.
   */
  fileKind: FileKind;
  /**
   * The chat runtime branch (agent + per-request context). OPTIONAL: a module
   * served outside the in-app chat omits it. `coding` does — it is reached only
   * through its own public OpenAI-compatible route, never `POST /api/chat`,
   * which rejects any module without a `runtime`.
   */
  runtime?: CodeModuleRuntime;
  /**
   * Renders the teacher's per-code detail body on /codes/[code]. Each module owns
   * its detail entirely — there is no shared "generic stats shell" a module
   * overrides; tutor/quiz share the `ConversationStats` component by calling it,
   * and writing renders its savers list. `searchParams` are the page's resolved
   * query params; a module reads only what it needs (e.g. writing's savers filter `q`).
   */
  renderDetail(
    entry: CodeEntry,
    searchParams: { [key: string]: string | string[] | undefined },
  ): Promise<ReactNode>;
}

export const codeModules: Record<CodeModule, CodeModuleDef> = {
  tutor: tutorModule,
  quiz: quizModule,
  writing: writingModule,
  coding: codingModule,
  robot: robotModule,
};

/**
 * Create-time validation for a module's activity: every module validates through its
 * `fileKind`'s Layer-2 validator (for tutor, the THOROUGH whole-library gate). There is
 * NO module-specific create validation, so this is derived from `fileKind` rather than
 * repeated in each descriptor.
 */
export function validateCodeFile(
  module: CodeModule,
  fileUrl: string,
  fetcher: Fetcher,
): Promise<FileValidationResult> {
  return fileValidators[codeModules[module].fileKind].validate(fileUrl, fetcher);
}
