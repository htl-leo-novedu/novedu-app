# `novedu-cli prompts`: dumping an activity's exact LLM prompts

`novedu-cli prompts` prints the exact system prompts an activity YAML produces, the
strings the app really sends to the model. The eval harness (`novedu-cli eval`,
`docs/cli-eval.md`) reuses the same dump, so it grades the production prompts
instead of its own copy. The seam is `lib/prompt-dump.ts`; the command is
`cli/src/commands/prompts.ts`.

These must hold; each is explained below:

- A dump runs the same builders and loaders production runs, never a copy (One
  implementation).
- Everything the CLI bundles stays free of `app/**`, the DB, `lib/llm/model.ts` and
  `"use server"`, and a change to it needs a CLI release (The CLI-bundled closure).
- A dump derives from the file alone, never from a code (Seam).
- A session token goes only to the signed-in Novedu server (Fetching).

## One implementation, never a copy

External tools must never re-implement prompt assembly. Every dumper calls the
production builders and loaders (the map is at the top of `lib/prompt-dump.ts`).

The production paths import the same builders: `lib/quiz-actions.ts` (grading
prompt, answer wrappers, discussion seed templates) and `lib/code-modules/quiz.ts`
(discussion prompt). The writing, coding and quiz loaders are the shared
`lib/*-resolve.ts` modules, which the app reaches through its DB fetcher
(`lib/*-fetch.ts`, `docs/files.md`) and the CLI through its `file:`-aware fetcher.
Both run `loadActivity` in `lib/activity-load.ts`.

The "no second implementation" tests in `lib/prompt-dump.unit.test.ts` fail if a
builder is redefined instead of imported. Golden tests pin the assembled strings
(`lib/quiz-grading-prompt.unit.test.ts`, `lib/quiz-discussion-prompt.unit.test.ts`).

## The CLI-bundled closure

The CLI bundles a slice of `lib/**`: the validators, schemas, prompt builders, the
dump seam, the eval layer, `lib/tutor-tools/` and `lib/board/`. That whole closure
imports nothing from `app/**`, the database or `lib/llm/model.ts`, and carries no
`"use server"`.

The reason is load-bearing: `app/mastra/scch.ts` runs a top-level `await` network
call at import time and is reached through `lib/llm/model.ts`, so one `app/` import
anywhere in the closure breaks the CLI.

The purity test in `lib/prompt-dump.unit.test.ts` enforces it. It walks the entire
transitive import closure of every `cli/src/**` module (on the shared
`tests/import-graph.ts`), so a server-only import N levels deep fails too. It also
checks the walk reached every seam module, so it cannot pass vacuously. Code that
must stay out of the closure lives in modules the closure does not import, for example
the coding error envelope in `lib/coding-http.ts` rather than `lib/coding-proxy.ts`
(`docs/coding.md`).

Because the closure ships inside the published binary, changing it reaches teachers
only through a CLI release, even with no `cli/` diff (`docs/cli-publish.md`).

## Seam

`lib/prompt-dump.ts` is the read-only sibling of the validator seam
`lib/file-validators.ts` (`docs/codes.md`). Both are keyed by `FileKind` and derive
from the file alone, never from a code entry.

So the dump reports the activity's own `llm` block. A code's per-code LLM override
(`effectiveLlm`, `docs/ai-models.md`) is out of scope: a file has no code.

There is no `fragment` prompt kind. A library produces no prompt of its own; its fragments
appear rendered in place inside the activities that place them.

Adding a prompt-producing kind takes one dumper entry plus its loader. The command
renders through the kind-agnostic `promptSections(dump)`, so it needs no change.

## Runtime loaders, not the authoring gate

`prompts` runs the lenient runtime loaders a student's request runs, because that is
what makes the output faithful. A quiz, writing or coding load failure is one
`ACTIVITY_LOAD_FAILED` error carrying the loader's message; a tutor's loader already
returns structured errors, which pass through unchanged. The strict authoring check (schema errors, duplicate
ids, whole-library fragment validation) is `validate`; the two complement each other.

## Fetching

Like `validate`, `prompts` needs no server, database or LLM: it takes a local path or
a `file:` or `http(s)` URL. An uploaded file on a Novedu server the CLI is signed in
to (`/api/files/<name>`) is fetched with that server's stored session token. No other
host ever receives a token, and an authenticated request refuses redirects
(`cli/src/file-fetcher.ts`).

## What each dump shows

The field-level shape is the types in `lib/prompt-dump.ts`. Facts the types do not
show:

- **tutor**: `tools` lists the opted-in built-in tools. Their definitions go on the
  wire with the system prompt (`docs/tutor-tools.md`).
- **robot**: `tools` holds the full tool definitions, because `robot_access` decides
  which ones the model gets (`docs/robot.md`).
- **coding**: `upstreamSystemMessage` is what the proxy really sends, built by the
  proxy's own `buildUpstreamChatBody` over an empty client body. When the calling
  agent sends no system message, the proxy prepends one carrying exactly this text;
  when it sends one, the same text is appended to the client's last system message
  so the teacher keeps the final word (`docs/coding.md`).
- **quiz**: `questions` is the resolved pool. For a compound quiz every `quiz_files`
  include is fetched, ids are the namespaced `"<alias>/<id>"` ones, and each imported
  question's grading prompt carries its source quiz's preamble (`sourcePreamble`).
  That preamble applies to grading only; the discussion prompt uses only the compound
  file's own instructions (`lib/quiz-discussion-prompt.ts` says why). Listening and
  reading material is part of each question's grading prompt, a dialogue with its
  speaker labels, and `seedMessages.comprehension` is the discussion's first message
  for such a question. A dump never looks for recordings.

## Tests

All hermetic, with no LLM, DB or network (`docs/testing.md`). Besides the guards
above, `cli/src/commands/prompts.unit.test.ts` covers the command and
`cli/test/prompts.integration.test.ts` the built binary.
