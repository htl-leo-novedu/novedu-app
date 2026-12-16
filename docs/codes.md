# Codes

How students reach an **activity** (a tutor chat, a quiz, a writing or a coding
activity) and how teachers mint and manage the **codes** that hand them out. The
bearer API channel (`GET`/`POST /api/codes`, `novedu-cli codes`) is in `docs/api.md`;
the shared prompt-fragment core every activity kind embeds is in
`docs/prompt-fragments.md`.

These must hold; each is explained in its section below:

- `checkCode()` re-runs on **every** student-facing server touch (The model).
- The thread token is the **only** thread isolation (Student entry & runtime dispatch).
- `novedu_user_chats` is the **only** user↔chat link, with four sanctioned
  exceptions; anonymity is enforced in the data layer (Chats, memory & attribution;
  Stats, transcripts & export).
- No resource-scoped Mastra memory while `resourceId` is the code (Chats, memory &
  attribution).
- A quiz's `evaluation` prompt never reaches the browser, and the internal agents are
  never web-reachable by students (Quizzes).

## The model

A code is a row in `novedu_codes` (`lib/db/schema.ts`); `generateCode()` makes it
unguessable.

**The stored row is the security boundary.** There is no signature and no stateless
link form: an activity opens if, and only while, a row with that code exists and
"now" is inside its window. `checkCode()` (`lib/code-store.ts`) is the single check,
re-run on **every** server touch (the student entry route, the runtime route, the
public coding routes, the module server actions), so an open activity stops
accepting input the moment its window closes. The module server actions open with
`verifyStudentActivity(code, module)` (`lib/activity-gate.ts`), which refuses with
one neutral message table shared with the runtime route. `lib/activity-gate.ts` and
`lib/quiz-verify.ts` must never gain `"use server"`: it would mint endpoints leaking
the `evaluation` prompts and code rows (`docs/reports.md`).

Columns whose meaning the schema does not show:

- **Window**: both bounds inclusive, UTC; a null bound is open (no start / no end).
- **`origin`**: documentation only. Lookups never read it; a code is found by its
  value alone, on whichever host serves the stage's database.
- **`anonymous`**: copied from the activity YAML **at create time** and never
  updated, even when the YAML changes later. Defaults are module-specific (tutor and
  quiz `true`, writing `false`, coding always `true`). See "Two reads of
  `anonymous`" below for why there are two copies.
- **LLM override** (`llm_provider` / `llm_model` / `llm_reasoning`): when set, it
  replaces the YAML's **whole** `llm:` block for every request under the code; an
  override without a reasoning level drops the YAML's level too. Provider and model
  are both-or-nothing (model ids are provider-specific), and a level needs the pair.
  A corrupt stored pair is logged and read as no override. Editable after create.
- **`moodle_enabled`**: the Moodle hand-in switch, only ever `true` for a quiz and
  inert while the server has no Moodle connection (`docs/moodle.md`).

## Three layers: FileKind → validator → CodeModule

The split lets a new activity, or a pure library kind, slot in without touching the
core flow.

1. **`FileKind`** (`lib/file-name.ts`): the kinds of YAML file, which drive the
   `/files` editor.
2. **The validator registry** (`lib/file-validators.ts`) is the **single source of
   truth** for "is this YAML valid, and what metadata does it carry". `/files` save,
   the Validate button and code create call it. `novedu-cli validate` runs the same
   `loadAndCheck*` checks directly, with its own fetcher and without the check that the
   server can reach the file's provider. The four activity kinds share one validator body
   (`activityValidator`); when a kind's check carries no metadata, `anonymous`
   defaults to the privacy-safe `true`. Each activity kind also has a separate,
   deliberately lenient runtime parser (`parseQuiz`, `parseCoding`, …) for the
   student path; the strict check is for authoring. The prompt-dump registry
   (`lib/prompt-dump.ts`, `docs/cli-prompts.md`) is its read-only sibling.
3. **The `CodeModule` registry** (`lib/code-modules/`): the shareable activities.
   - `types.ts` must stay **client-safe**: client components import the module names
     from it.
   - `registry.ts` is **server-only**. Create-time validation is not a descriptor
     field; it is derived from the descriptor's `fileKind` (`validateCodeFile`), so a
     module cannot wire the wrong validator.
   - `runtime` (agent id + per-request context) is optional: `coding` has no in-app
     agent, is reached only through its own key-authenticated `/api/coding/v1`
     routes (`docs/coding.md`), and the CopilotKit route 404s any module without a
     `runtime`. The code string alone opens nothing there.
   - `renderDetail` owns the whole teacher detail body on `/codes/[code]`; there is
     no shared "stats shell" a module overrides. Descriptors call server components
     as plain functions, so no JSX lives in the server-only registry.
   - Every module shows the same `ShareLinkResult` on the edit page, where create
     redirects; there is no per-module result override.

Student **rendering** is deliberately not a registry seam: it is a plain
`switch (entry.module)` in `app/[code]/page.tsx`.

**Adding a pure library kind** is one `FILE_KINDS` entry plus one validator, with no
module; the `fragment` kind is the proof.

### Adding a module

The generic flow (code store, runtime route, attribution) dispatches on
`module`/`fileKind`, so it never changes; create validation and the share-link
result come for free. Start with `FILE_KINDS` (`lib/file-name.ts`) and
`CODE_MODULES` (`lib/code-modules/types.ts`). An in-app agent is registered in
`app/mastra/index.ts`; a memory-backed one takes `chatMemory()` +
`reasoningStrippingProcessor` (`docs/chat.md`). Build a kind from the shared steps, not from a copy of
another kind: `loadActivity`/`parseActivityYaml` and `checkInstructions`
(`lib/activity-load.ts`), `loadAndValidate` for the authoring check,
`verifyStudentActivity` for the server actions, `lib/llm-context.ts` +
`app/mastra/agent-context.ts` for the agent.

The compiler names every seam that is an exhaustive `Record` or `switch`
(`codeModuleLabels`, `MODULE_ICONS`, `MODULE_ROW_ACCENT`, `KIND_TONES`,
`codeModules`, the student render case, `fileValidators`, `readAnonymousFlag`,
`promptDumpers`, `runValidate`). These it does not name, so extend them by hand:

- the badge tone in `components/ui/badge.tsx`, the `/files/new` kind options
  (`app/files/new/create-file-form.tsx`);
- the Zod schema's `schemaRegistry` entry (`lib/schema-gen/index.ts`);
- the `PromptDump` union, plus a `promptSections` case when the kind has more than
  one `system` prompt (`lib/prompt-dump.ts`); `PURE_MODULES` in
  `lib/prompt-dump.unit.test.ts` for a new CLI-bundled module;
- per-code rows: join the code delete (`deleteCodeRows`, `lib/code-stats-store.ts`);
  a kind without Mastra threads needs its own count in `getInteractionCounts`;
- metering counters (`lib/usage-store.ts` + their columns) and their readers in
  `lib/student-facts-store.ts`, `lib/teacher-facts-store.ts` and
  `lib/achievements/derive.ts`; the student achievement families
  (`lib/achievements/catalog.ts`, `app/_home/badge-disc.tsx`, the `--fam-*` tokens).
  `KIND_COUNT` follows `CODE_MODULES`, so a new module raises the "Full Toolkit" bar;
- the CLI: `formatOutcome` (`cli/src/commands/validate.ts`) and a `format<Kind>Result` (`cli/src/format.ts`),
  `GROUP_MODULES` (`lib/registry-schema.ts`), the kind lists in the CLI help texts,
  `cli/package.json`'s description and `cli/README.md`; `EVAL_KINDS` +
  `evalRunners` only if the kind gets evals;
- fixtures under `test-fixtures/activities/<dir>/`;
- `docs/<kind>.md`, its line under "Where to read" in AGENTS.md, and the teacher-guide
  chapter (`teacher-docs/CHAPTERS.md`).

## Student entry & runtime dispatch

`app/[code]/page.tsx` is a thin dispatcher: `checkCode`, record the user's recent
codes off the response path, mint a server-side `threadId` and sign its thread
token, then hand over to the module's render component.

The **runtime route** (`app/api/copilotkit/[[...slug]]/route.ts`) uses one header
scheme, `x-code` + `x-thread-token`. They are headers, not a query string, because
CopilotKit appends sub-paths such as `/info` to the runtime URL. The route
`checkCode`s the header, picks the agent from `codeModules[module].runtime`, and runs
only that agent: any other agent id 404s, and the per-request runtime **registers
only that agent** (`MastraAgent.getLocalAgent`, never Mastra's whole registry), so
the internal agents (`quizEvaluator`, `evalJudge`, `evalTutor`) are unknown to it.

**Thread ownership.** Every thread-touching request (`run`, `connect`, `stop`) must
carry an `x-thread-token`, an HMAC over `(code, userId, threadId)`
(`lib/thread-token.ts`), that matches the session user. This is the ONLY thread
isolation: Mastra fetches threads by id without checking the `resourceId`. It is
stateless on purpose, because an ownership table would break the anonymity promise
below. Runtime endpoints the app does not use 404, and `/info` advertises no thread
endpoints.

**LLM resolution.** Every use of an activity's `llm:` block goes through
`effectiveLlm(entry, activityLlm)` (`lib/code-store.ts`, whose comment lists the call
sites): the code's override wins wholesale. Availability (`providerUnavailableReason`)
is checked on the EFFECTIVE provider, at save time and per request. Metering needs no
extra wiring: the exporter reads the resolved provider and model off the generation
span, and the coding proxy meters the effective pair explicitly (`docs/ai-models.md`).
Tutor tool grants (`tools:`) live only in the YAML; the code row, the runtime route
and the override know nothing about them (`docs/tutor-tools.md`).

**The one role-dependent choice** is which `AgentRunner` feeds the stream. Everyone
but a proven effective teacher gets `ReasoningStrippingRunner`, so a thinking model's
reasoning never reaches a student. It fails closed and honours "view as student".
This is a display gate only; the code and thread-token checks are identical for
every caller (`docs/chat-copilotkit.md`).

## URLs & recent codes

An activity lives at `/<code>`, with no query parameters; the start page's code field
also accepts a bare code or a pasted URL (`docs/home.md`). `app/[code]` catches every
non-static single-segment path, so an unknown one gets the "unknown code" page; a
malformed code is rejected by `CODE_PATTERN` without a database read. Recent codes
(`novedu_recent_codes`) are recorded after every successful open. Opening a recent
code that turns out `unknown-code` or `expired` removes it; `not-started` and a
transient `lookup-failed` keep it. Recents are deliberately separate from chat
attribution: they say "this user opened this code", never which chat is theirs.

## Creating & editing codes

`/codes/new` is gated twice, `requireTeacherPage()` on the page and
`requireTeacherUserId()` in the action. The window is converted to unix seconds **in
the browser**, the only place the teacher's time zone is known.

The create pipeline is `createCodeForUser` (`lib/code-service.ts`), a plain module
that takes a verified user id; auth never enters it. Two thin channels call it with
identical semantics: the form's `createCodeAction` and the bearer `POST /api/codes`.
It gates an override's provider, validates the file through the module's validator,
**freezes** `anonymous` from the result, and inserts the row. A storage failure is a
hard error, since without a row there is nothing to hand out.

**The LLM override** swaps only the LLM; the prompt, `anonymous` and everything else
still come from the YAML. A tutor's `llm.imageInput` still gates photo upload, so a
vision tutor needs a vision-capable override model (documented, not enforced). The
quick-pick list (`lib/llm/presets.ts`) is a convenience, never an allowlist: the
save-time gate refuses an unconfigured provider.

**The "Activity's LLM" field** is display only and never fills or gates the
override. Next runs a
client's server actions one at a time, so a save sent while a slow host is still
being read waits for that read, at most its 10-second cap (`lib/activity-llm.ts`).

**Editing** uses the same form and changes only the note, the window, the LLM
override and, for a quiz, the Moodle switch. The module and file URL are shown
read-only and never submitted, so the frozen `anonymous` flag stays valid and no YAML
re-validation is needed. The Moodle checkbox travels with a hidden `moodleField`
marker; a save without it (no Moodle connection, so no checkbox) keeps the stored
switch.

**`/codes`** lists ALL codes across modules: any effective teacher may see and manage
every code (finer RBAC is planned). Filtering happens in the database through URL
search params (`docs/filtered-lists.md`); the interaction counts are one aggregate
query for the whole page.

A publication with many activities mints them with `novedu-cli codes sync` from an
activity registry (`docs/registry.md`).

## Chats, memory & attribution

The `threadId` is minted server-side and proven by the thread token, in three
places, each re-verifying the code first: `app/[code]/page.tsx` on every load,
`startDiscussion` for a
quiz discussion, and `startNewTutorThread` behind the tutor's "Start over". A minted
thread is never replaced; an abandoned one stays readable by the teacher.

Tutor resume after a reload and "Previous conversations" are in
`docs/chat-copilotkit.md`; the new chat reuses both actions (`docs/chat.md`). Both
create no new user↔thread link, so an anonymous tutor stays unlinkable. "Previous
conversations" exists only when BOTH copies of `anonymous` are `false`
(`historyEnabled`, `lib/tutor-history-gate.ts`), which is exactly when conversations
are recorded AND the teacher sees names:

| frozen | live | rows written | teacher sees names | history |
| --- | --- | --- | --- | --- |
| false | false | yes | yes | **on** |
| false | true | no (new threads) | yes (old rows) | off |
| true | false | yes | no | off |
| true | true | no | no | off |

**Join model.** Drizzle- and Mastra-owned tables relate **by value, never by foreign
key** (`docs/database.md`):

```
novedu_codes.code           = novedu_user_chats.code = mastra_threads.resourceId
novedu_user_chats.thread_id = mastra_threads.id      = mastra_messages.thread_id
novedu_user_chats.user_id   = novedu_user.id   (the student)
novedu_codes.created_by     = novedu_user.id   (the teacher)
```

**`novedu_user_chats` is the ONLY place tying users to chats**, with four sanctioned
exceptions, each behind an explicit notice to the student:

- `novedu_reports`: a student who files a report waives anonymity for it, even under
  an anonymous code (`docs/reports.md`);
- `novedu_coding_keys`: requesting a personal coding key stores the requester
  (`docs/coding.md`);
- `novedu_quiz_results`: only on the student's own choice on the Finish page; no
  teacher reader at all, not even an aggregate (`docs/home.md`);
- `novedu_moodle_targets` (with `novedu_moodle_links`): only after the student
  confirmed the account link; no teacher reader (`docs/moodle.md`).

The per-code rows of all four are deleted with their code; the Moodle account link
itself goes only by the student's own unlink. The teacher dashboard counts identified
students through `studentsStatement` (`lib/teacher-facts-store.ts`), which unions the
stores' per-student rows inside the query and returns counts and dates only.

**Two reads of `anonymous`.** Attribution (`recordUserChat`, called from the runtime
route via `after()` once a token-verified run got a 2xx) reads the flag **live** from
the YAML, so switching an activity to `anonymous: false` starts attributing at once.
A YAML load failure counts as anonymous and is retried, not cached. The stats pages
read the copy **frozen** on the code instead, so whether per-student numbers show
stays stable for the code's lifetime.

**Memory scope.** With `resourceId = code`, any resource-scoped Mastra memory
(working memory, semantic recall) would be shared by every student on the code. Only
the per-thread `lastMessages` window is configured; keep it that way or rethink the
scoping first.

**Only the new turn is persisted per run.** CopilotKit re-sends the entire client
history on every run. The `@ag-ui/mastra` bridge drops every incoming message whose
id is already stored, so Mastra appends only the new user message and its reply. When
every incoming message is already stored, or the recall throws, the bridge forwards
the full history: the store upserts by id, so no duplicate rows, but the model sees
the re-sent history on top of the recalled window for that turn. Otherwise the
model's whole view is the `lastMessages` window (`chatMemory()`,
`app/mastra/agent-context.ts`). Older conversations that stored the re-sent history
as telescoped runs are collapsed on read (`collapseReplayedRuns`).

## Stats, transcripts & export

The teacher pages live under `/codes` so the student catch-all `/[code]` never
collides. They are **role-gated, not owner-gated**: any effective teacher may read
any code's stats and conversations. That is separate from the thread token, which
stays the student-side isolation.

- **`/codes/[code]`** gates, then hands the body to the module's `renderDetail`. An
  "interaction" is a Mastra thread with at least one user message. Anonymity is
  enforced **in the data layer**: for an anonymous code (the frozen flag),
  `getCodeStats` nulls every user id and name and returns a student count of 0, even
  if `novedu_user_chats` holds rows from a later YAML toggle. The UI checks are
  belt and braces.
- **`/codes/[code]/c/[threadId]`** is a read-only transcript; no agent ever runs or
  connects there (`docs/chat-copilotkit.md`). Its provider still pings `/api/copilotkit/info`,
  which the runtime route serves as **auth-only metadata** (the student-facing agent
  list, no chat data) without an `x-code`. Every `ModuleChat` agent must be in that
  list, because CopilotKit's client throws for an agent id it does not find; the
  internal agents never are. The data endpoints stay gated by code AND thread token.
- **Conversation export** (`GET /api/codes/<code>/conversations`, `novedu-cli codes
  export`, `docs/api.md`) is **creator-only** and carries **no identity for any
  code**: its store reads only the Mastra tables and never joins `novedu_user_chats`
  or `novedu_user`. It is not a `checkCode()` site; the caller is a teacher on the
  bearer channel.

Teachers can read the *content* of conversations under codes by design: `anonymous`
hides *who* a student is, never *what* they wrote.

## Quizzes

- **`evaluation` never reaches the browser.** It is the server-only grading prompt;
  `toPublicQuiz` strips it (with `model`, `anonymous`, `discussion`, the preambles)
  and the runner ships only the `QuizPublic` projection.
- **Instructions feed both grader and discussion.** The top-level `instructions` and
  `discussion.instructions` are rendered once at load (`loadQuiz`); a failure in
  either fails the load closed. The rendered preamble is prepended to both the
  grading prompt and the discussion prompt, so one safety or persona fragment governs
  both. `evaluation` stays a plain string with no markers.
- **Compound quizzes (`quiz_files`)** are LIVE includes, so a final quiz over chapter
  quizzes never goes stale. All of it happens at import time in `resolveQuiz`
  (`lib/quiz-resolve.ts`), so downstream a compound is just a quiz with more
  questions. Imported ids are namespaced `<alias>/<id>` (own ids may not contain
  `/`). A chapter's own preamble travels with its questions for **grading only**, so
  a question grades the same in both quizzes; the discussion uses only the compound's
  own instructions. Everything else of an included quiz (`llm`, `anonymous`,
  `shuffle`, `discussion`, `question_count`, …) is ignored. Includes are one level
  deep and fail closed: any include problem fails the whole load, so an exam never
  silently shrinks.
- **Attempts are client-side.** The question sequence (`lib/quiz-sequence.ts`) and
  skipping (`lib/quiz-attempt.ts`) are pure client modules; skips never reach the
  server. Grading is per question and stateless, and there is no server-side attempt
  enforcement.
- **Question images** carry no secret, so they survive `toPublicQuiz` and are
  resolved server-side (`docs/images.md`).
- **Listening and reading material** (`comprehension`, `lib/quiz-comprehension.ts`)
  comes before the question, which is not rendered until the student selects
  **Show question** (it is in the page's data: presentation, not protection).
  - **The browser gets what the modes show.** `toPublicQuiz` sends the transcript only
    when a mode shows text. For a listen-only question neither the page nor an error may
    carry the words. That is a projection, not exam security: the recording itself still
    says them, and feedback or discussion may quote them.
  - **The grader and the discussion always get the text**, labelled as material so it is
    not read as instructions. It stays literal: `{{…}}` markers in it are never rendered.
  - **The lenient parser is strict here.** Half-read material would show students the
    wrong thing, so a malformed block fails the load and names the question.
  - **Students only ever play what is stored.** `loadQuizAudio`
    (`lib/quiz-audio-actions.ts`) re-checks the code and the thread token, loads the quiz
    from the code's own URL and returns the MP3 or "missing". The client sends a question
    id, never a URL, a voice or a file name. A missing recording never blocks the
    question. Student quiz actions never call Azure Speech. Teachers generate the
    recordings (`docs/files.md`, "Quiz audio").
- **Photo answers.** The effective `imageInput` (quiz default, per-question override)
  is re-derived on every server action; the client copy is never trusted. Two
  different size limits: `MAX_RAW_IMAGE_BYTES` (`lib/image-normalize.ts`, browser
  only) bounds what may be picked, `MAX_IMAGE_BYTES` (`lib/answer-images.ts`, shared
  with the tutor) what may be sent, and `normalizeStudentImage` sits between them.
  Both quiz actions re-validate (JPEG and PNG only). Photos travel as base64 data
  URLs through the server actions, which is why `next.config.ts` raises the
  server-action body limit. Grading persists nothing; a discussion seeds the photos
  as stored `file` parts, so the teacher's transcript shows them by design.
- **Grading** runs the memory-less `quizEvaluator` from `submitAnswer`
  (`lib/quiz-actions.ts`), which re-verifies the code and re-loads the quiz. The
  grader is never web-reachable by students (see the runtime route above); its only
  other caller is the teacher-only `POST /api/eval/grade`, which supplies its own
  prompt. `evalJudge` and `evalTutor` follow the same rule, called only by
  `POST /api/eval/judge` and `POST /api/eval/respond` with client-supplied prompts
  (`docs/cli-eval.md`).
- **Discussion.** `startDiscussion` verifies the code, mints a thread, stores three seed messages (question, answer, verdict and
  feedback) in it, and returns only `{ threadId, threadToken }`. The chat starts
  visually empty while the model recalls the seeds from memory; the seeds never reach
  the client. For a question with listening or reading material the first seed holds the
  material too.

## Lifecycle

Codes are never garbage-collected, so upcoming and expired codes stay listed; an
expired code no longer opens, but its stats stay readable. A code and all its data
persist until a teacher deletes it on `/codes`, the only delete path
(`deleteCodesAndData`, `lib/code-stats-store.ts`).

## Testing

`docs/testing.md` has the approach. Two code-specific points:

- `mintCode` (`e2e/code.utils.ts`) inserts rows straight into `novedu_codes`, so any
  browser spec that mints or resolves a code needs the live database: tag it `@live`
  plus `@live-db` (or `@live-llm` when it needs a real model).
- The security gates run in CI with **no** database, because they short-circuit
  before any runtime is built (`app/api/copilotkit/[[...slug]]/route.unit.test.ts`
  with the real thread-token HMAC, `lib/code-store.unit.test.ts`).

## Not built yet

Teacher-defined memorable codes, per-question result aggregates with server-side
attempt recording, and finer-grained RBAC.
