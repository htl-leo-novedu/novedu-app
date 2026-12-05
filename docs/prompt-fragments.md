# Prompt fragments

The shared prompt-fragment core in `lib/prompt-fragments/`: it turns an activity's
**host text** (with inline `{{fragment}}` and `{{file}}` markers), its fragment
**libraries** and its plain **text files** into a finished prompt string. It is not an
activity module. All four activity kinds (tutor, quiz, writing, coding) build on it,
so a persona or safety fragment written once is reusable by every kind. The authoring
guides are `activities/tutors/README.md` (the fragment format, with examples) and
`activities/fragments/README.md` (the library schema).

These must hold; each is explained below:

- `handlebars` is imported only inside `lib/prompt-fragments/` (The isolation invariant).
- Text-file content is spliced verbatim and never compiled (Security posture).
- Runtime loaders fail closed on any fetch, placement or render error (Runtime vs. authoring).
- Prompts render server-side in the load layer, never in `lib/llm/endpoint.ts` (Who consumes it).

## Inline placement

An activity has **no** document-level `fragments:` list and no `priority`. Its host
text is a Handlebars template, and the author places each fragment exactly where it
belongs with an inline marker such as `{{fragment "shared.persona" level="beginner"}}`.

- The reference is a quoted string literal `"alias.id"`, split at the **first** dot:
  the alias cannot contain a dot, the fragment id may.
- Inline hash args are the only variable source: strings and booleans natively,
  string arrays through the `array` subexpression helper. Per placement, the
  fragment's `input_schema` defaults apply and an inline arg always wins.
- A fragment may be placed many times with different args. It appears only where
  placed; order is textual position, nothing else.

A `{{file "alias"}}` marker splices a fetched plain-text file (course material, a
sample solution) declared under `text_files:`. Its reference is a **bare alias** with
no dot, because there is nothing to select inside a plain file. Optional `from=` /
`to=` line numbers select a range (`lib/prompt-fragments/text-files.ts` owns the line
semantics for both validation and rendering). A `from` beyond the end of the file is
always an error, since an empty splice would silently drop material. A `to` beyond it
is an authoring error but clamps at runtime, so a source file shortened after
validation degrades gracefully.

## The module

`lib/prompt-fragments/` is the single owner of Handlebars, placement checking, the
fragment schemas and the load pipeline. Consumers import from the
`lib/prompt-fragments/index.ts` barrel and never re-implement any of it.

`assembleFragmentPrompts` (`lib/prompt-fragments/load.ts`) is the one orchestrator:
it fetches a document's libraries and text files once, checks placements across all
of the document's host texts, and renders each host. `assembleFragmentPrompt` is its
single-host wrapper.

**Template semantics are opt-in.** A block that declares neither `fragment_files`
nor `text_files` returns its host text byte-for-byte, with no fetch and no Handlebars
compile. This protects plain activities, and the authoring tutors whose prose shows
sample markers as teaching content.

## The isolation invariant

`handlebars` is imported by exactly three files, all under `lib/prompt-fragments/`:
`assemble.ts` (fragment-content render), `fragment.ts` (whole-library check) and
`host-template.ts` (the isolated `Handlebars.create()` instance that alone carries
the `fragment`, `array` and `file` helpers). `COMPILE_OPTIONS` is referenced only
inside the module. `lib/prompt-fragments/isolation.unit.test.ts` enforces both, and
asserts the three importers exist so a rename cannot make it pass vacuously.

Because fragment content renders on the default instance, which has no `fragment`
helper, a fragment that calls `{{fragment}}` fails closed. Nesting is out of scope by
design. `text-files.ts` only slices strings and stays out of the importer set.

## The document-level block

Every kind embeds the same block: `fragment_files:` and `text_files:`, each entry an
`id` alias (no dot) plus an http(s) or relative `url`. The two lists share **one
alias namespace**: an `id` may not repeat across them, so every marker alias resolves
unambiguously. The tutor nests the block under `prompt:`; quiz, writing and coding put
it at the document root.

Severity: an undeclared variable, a declared library or text file no marker uses, and
a futile `default` on a required property are **warnings**; every other finding is an
error. `lib/prompt-fragments/errors.ts` lists every code with its meaning.

A fragment's `version` and its `classification` block validate but drive nothing. No
versioning or override semantics exist.

## Who consumes it

All four kinds resolve their block and host text through the same pipeline; each
kind's doc covers its runtime seam.

- **Tutor** (`lib/tutors/`): `loadAndBuildTutorPrompt` passes `tutor_instructions`.
  `lib/tutors/` holds only tutor-specific code.
- **Quiz** (`docs/codes.md`): `loadQuiz` renders both host texts in one pass. The
  top-level `instructions` becomes the server-only `Quiz.instructionsPreamble`,
  prepended to both the grader prompt and the discussion chat. `discussion.instructions`
  is discussion-only. `toPublicQuiz` copies neither. Per-question `evaluation` takes no
  markers. The `quiz_files` includes are not a fragment mechanism: questions are data,
  and each included source's own `instructions` render through the same seam.
- **Writing** (`docs/writing.md`) and **Coding** (`docs/coding.md`): `loadWriting` and
  `loadCoding` render `instructions`. Rendering stays in the load layer, never in
  `lib/llm/endpoint.ts`, which stays provider-blind and side-effect-free.

## Literal text and whitespace

- In an activity that declares fragments or text files, a literal `{{` must be escaped
  as `\{{`. A forgotten escape fails at save time with Handlebars' line and column, and
  fails closed at runtime. It never silently drops text.
- House policy: put a marker on its own line; surrounding blank lines are preserved.
  The `~` trim variant works but is deliberately undocumented, because it eats
  adjacent blank lines aggressively.

## Runtime vs. authoring

The `validateLibraries` load option strict-renders **every** fragment in every
referenced library, not only the placed ones, and also turns an out-of-range `to=`
into an error.

- **Runtime loaders** (`loadQuiz`, `loadWriting`, `loadCoding` and the tutor's runtime
  path) pass `false`: chat start, quiz grading and the per-request coding proxy need
  only the finished prompt. Any fetch, placement or render failure is a hard
  `{ ok: false }`.
- **Authoring validators** (share time, the validate page and API, the CLI) pass
  `true`, so a broken fragment anywhere in a referenced library is caught before the
  first student opens the activity.

Fragment and text-file fetches go through the same fetcher the activity was read
with. For app-hosted YAML that is `appHostedFetcher` (via `loadActivity` in
`lib/activity-load.ts`), so an app-hosted ref resolves from the database, never by a
loopback fetch (`docs/files.md`).

## Security posture

Rendering is server-side inside the load path; finished prompts, grading prompts and
coding system prompts never reach the browser. The URL scheme gate (http(s) on the
server; the CLI adds `file:`) applies to fragment and text-file fetches exactly as to
the activity YAML, and a size cap bounds each text file.

Text files are strictly less powerful than fragments: their content is spliced
verbatim and never compiled, so fetched material can never run template logic and a
literal `{{` in it is inert.
