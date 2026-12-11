import { describe, expect, it } from "vitest";
import { importSpecifiers, readModule, resolveImport, sourceFiles } from "@/tests/import-graph";

// Stores that hold a student's own data have NO reader beyond the paths listed
// here, by construction. A new importer (a route handler, a bearer endpoint, a
// teacher page) must fail here first, and so must an existing importer reaching
// for a further store function. Where a store owns app tables, no other module
// may name the table object or the table either: only the schema and the store
// spell them.

type StoreRule = {
  store: string;
  /** Importer → the store functions it may import (types are free), or "any". */
  allowed: Record<string, string[] | "any">;
  /** The store's table objects and table names, when it owns app tables. */
  tables?: RegExp;
};

const STORES: StoreRule[] = [
  // Saved quiz results (docs/home.md → Saving a quiz result): the save action,
  // the start page's facts, the Settings page and its actions, and the
  // code-delete path, whose helper returns nothing.
  {
    store: "lib/quiz-result-store.ts",
    allowed: {
      "app/settings/page.tsx": ["countOwnQuizResults"],
      "lib/code-stats-store.ts": ["deleteResultsForCode"],
      "lib/quiz-actions.ts": ["saveQuizResult"],
      "lib/student-facts-store.ts": ["listOwnQuizResults"],
      "lib/user-settings-actions.ts": ["deleteOwnQuizResults"],
    },
    tables: /\bquizResults\b|novedu_quiz_results/,
  },
  // Moodle links and hand-in targets (docs/moodle.md): the arrival check and
  // route, the Moodle actions, the quiz page (its own target), the Settings page
  // (its own link) and the code-delete path, whose helper returns nothing.
  {
    store: "lib/moodle-store.ts",
    allowed: {
      "app/[code]/render-quiz.tsx": ["getOwnTarget"],
      "app/lti/arrive/route.ts": ["storeTarget"],
      "app/settings/page.tsx": ["getOwnLink"],
      "lib/code-stats-store.ts": ["deleteTargetsForCode"],
      "lib/moodle-actions.ts": [
        "getOwnLink",
        "getOwnTarget",
        "linkAndStoreTarget",
        "markHandedIn",
        "storeTarget",
        "unlinkOwn",
      ],
      "lib/moodle-arrival.ts": ["findLinkState"],
    },
    tables: /\bmoodleLinks\b|\bmoodleTargets\b|novedu_moodle_links|novedu_moodle_targets/,
  },
  // Students' tutor conversations, read straight out of Mastra's tables and the
  // student-side view of `novedu_user_chats` (docs/chat-copilotkit.md). Every caller runs
  // behind the session and, for messages, the thread-token proof over (code,
  // session user, thread): the tutor actions, the runtime route's snapshot runner,
  // and the shared history gate whose ownership branch they both use.
  {
    store: "lib/tutor-history-store.ts",
    allowed: {
      "app/api/copilotkit/history-snapshot-runner.ts": "any",
      "lib/tutor-actions.ts": "any",
      "lib/tutor-history-gate.ts": "any",
    },
  },
];

const production = sourceFiles("lib", "app", "components").map((rel) => ({
  rel,
  source: readModule(rel),
}));

/** The value names `rel` imports from `store` (`import type { … }` and `type X` are free). */
function namedImportsFrom(rel: string, source: string, store: string): string[] {
  return [...source.matchAll(/import\s*\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)]
    .filter((m) => resolveImport(rel, m[2] ?? "").rel === store)
    .flatMap((m) => (m[1] ?? "").split(","))
    .map((name) => name.trim())
    .filter((name) => name && !name.startsWith("type "))
    .map((name) => name.split(/\s+as\s+/)[0] ?? name)
    .sort();
}

describe.each(STORES)(
  "guard: $store has no reader but its listed paths",
  ({ store, allowed, tables }) => {
    it("only the listed modules import it, each only its own functions", () => {
      const imports = Object.fromEntries(
        production
          .filter(({ rel, source }) =>
            importSpecifiers(source).some((spec) => resolveImport(rel, spec).rel === store),
          )
          .map(({ rel, source }) => [
            rel,
            allowed[rel] === "any" ? "any" : namedImportsFrom(rel, source, store),
          ]),
      );
      const expected = Object.fromEntries(
        Object.entries(allowed).map(([rel, names]) => [
          rel,
          names === "any" ? names : [...names].sort(),
        ]),
      );
      expect(imports).toEqual(expected);
    });

    it.runIf(tables)("no other module names its table objects or tables", () => {
      const owners = ["lib/db/schema.ts", store];
      const offenders = production
        .filter(({ rel, source }) => !owners.includes(rel) && tables?.test(source))
        .map(({ rel }) => rel);
      expect(offenders).toEqual([]);
    });
  },
);
