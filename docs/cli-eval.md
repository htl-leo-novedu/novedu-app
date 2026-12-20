# `novedu-cli eval`: measuring what an activity's model actually does

A teacher writes an **eval file**; the CLI replays it through the **real production
path** and reports what the model did. Two kinds, one command:

| Kind | The eval file holds | Each case is | What is checked |
| --- | --- | --- | --- |
| **quiz** (the default) | golden answers with the verdict each *must* get | one golden answer | the **verdict** (gating) + an LLM judge on the **feedback** (reporting) |
| **tutor** | scripted conversations ending on a student turn | one conversation | an LLM judge on the **generated response** (reporting) |

The `kind` is **inferred from the file**; there is no flag, so one invocation may mix
both. The offline prompt assembly, fan-out, retries, breakers and reports are shared.

Unlike `validate` and `prompts`, `eval` **runs the model**, so it is teacher-only and
needs a signed-in CLI. Everything else (reading the eval, resolving the target activity,
assembling every prompt) happens **locally**, which is why an eval works on an unpushed
working copy. Flags are in `cli/src/commands/eval.ts`; authoring examples and the
teacher-facing guide are in `activities/evals/README.md`.

These must hold; each is explained below:

- `quizEvaluator`, `evalJudge` and `evalTutor` are never web-reachable by students; the
  eval routes are teacher-bearer only and every system prompt comes from the client (Who
  can reach the eval agents).
- The judge and the `required_tools` check **report and never gate**, for both kinds
  (Report-only, and how it degrades).
- A failing judge model **degrades** the run; it never aborts it (Report-only, and how it
  degrades).
- The exit code is over CASE verdicts and run health, never per-repeat rows, flags or
  instability (Report semantics).
- Nothing about an eval run is stored server-side: no queue, no history, no memory
  (Architecture).

Read this before touching `lib/eval-schema.ts`, `lib/eval-validate.ts`,
`lib/quiz-feedback-judge.ts`, `lib/tutor-judge.ts`, `cli/src/eval-run.ts`,
`cli/src/report-md.ts`, `cli/src/retry.ts`, `cli/src/commands/eval.ts`,
`app/api/eval/**`, `app/mastra/eval-agents.ts`, or the fake grader/judge/tutor in
`test-fixtures/serve.mjs`.

## The eval file

The format is the strict zod schema in `lib/eval-schema.ts`, a discriminated union on
`kind` (omitted means `quiz`). Its editor schema is generated to
`activities/evals/eval-yaml.schema.json`.

### The quiz kind

- **`expect`** (one verdict or a list of acceptable ones) is derived from the grader's
  own verdict schema (`lib/quiz-verdict-schema.ts`), so the format cannot drift from
  what the grader can answer.
- **`question`** must name a question of the RESOLVED pool. A question imported through
  `quiz_files` uses its namespaced `"<alias>/<id>"` id, the same id
  `novedu-cli prompts --kind quiz` prints.
- Golden answers are teacher-authored synthetic data. No student text is involved and
  nothing is stored.
- The grader reads a question's listening or reading material exactly as for a student,
  because the prompt comes from the same builder. An eval needs no recording.
- Text only: a question with `imageInput` can be evaluated on typed answers; golden
  answers cannot carry photos.

### The tutor kind

- The teacher scripts the **whole** exchange, prior tutor turns included. The model under
  test generates exactly **one** response and the judge evaluates only that one. Like
  "one request = one golden answer", this keeps each case stateless, fan-out-able and
  deterministic in its prefix.
- There is deliberately **no `expect` analogue**: a tutor turn has no verdict. The two
  findings are the judge's and the deterministic `required_tools` check, and both
  report only.
- `grading_instructions` attach **per conversation only**. Course-wide rules already live
  in the tutor's system prompt, which the judge checks anyway; a file-level block would
  duplicate them.

#### `required_tools`

A conversation may name built-in tools (`docs/tutor-tools.md`) the generated answer must
have called.

- **At least once, per tool.** No counts, ordering, or argument/result assertions. Extra
  calls are always fine and never reported as a problem; there is deliberately no
  `forbidden_tools`.
- Cross-checked against the TARGET tutor's `tools:` grant at check time. A tool the tutor
  was never granted can never be called, so the FILE is invalid (`EVAL_UNGRANTED_TOOL`):
  run health, not a finding repeated on every repeat.
- **Report-only**, like a judge flag: a case where any repeat missed a required tool is
  `toolsFlagged`, stays `ok`, and leaves the exit code alone.
- The check needs the server to report its tool calls. A case declaring `required_tools`
  against a server whose `200` has no `toolCalls` field is **errored** with a terminal
  message (update the server): "could not check" must never render as "nothing
  missing". Cases without `required_tools` are unaffected.

### Checking a file offline

`novedu-cli validate <file> --kind eval` checks either kind without spending a token. It
also runs the **strict check of the target's own kind** (exactly what `--kind quiz` /
`--kind tutor` run), so validating an eval never asserts less about the target than
validating the target would. A tutor eval whose target is a quiz (or the reverse) is an
`EVAL_TARGET_ERROR`. The `eval` command itself deliberately uses the LENIENT runtime load,
because what the model really receives is the point there (the split
`docs/cli-prompts.md` describes).

A `target` uploaded to Novedu (`/api/files/<name>`) is read with the CLI's stored session
token for that server, the same fetcher as `validate` / `prompts`.

## Architecture: local fan-out, stateless server

The CLI resolves the target and assembles every prompt offline through `dumpPrompts`
(the app's own builders), then fans out cases × repeats with bounded concurrency. Each
repeat makes one generation call, then (when judging is on) one judge call whose subject
is built from **that repeat's** output:

- quiz: `POST /api/eval/grade`, then `POST /api/eval/judge`;
- tutor: `POST /api/eval/respond`, then the same `POST /api/eval/judge`.

**One HTTP request handles exactly one case** and lasts as long as a real student
submission. There is no queue, job, worker or run history: nothing to time out, and a
dropped case is simply retried. The judge is a dependent step of its repeat, not a
barrier over the file. Wire contracts for all three routes are in `docs/api.md`; the
three routes share the `api/eval` proxy exclusion, the 400-terminal / 502-retryable split
(`lib/llm/upstream-error.ts`) and the optional `usage` derivation
(`app/api/eval/shared.ts`), and all three persist nothing.

### The grade endpoint

`POST /api/eval/grade` runs the **identical** grading path `submitAnswer` runs: the
memory-less `quizEvaluator`, the verdict schema as structured output, and
`buildAnswerMessage` over the **trimmed** answer. Any divergence breaks the promise that
an eval measures the exact production prompt.

### The tutor endpoint

`POST /api/eval/respond` runs the memory-less `evalTutor` (`app/mastra/eval-agents.ts`).

- **The tutor's real `tools:` grant is bound** through the runtime's `selectTutorTools`,
  with simulated acceptance for `create_media`. It validates the script and counts
  the call without creating or billing a recording. A tool name the catalog does not know is a **terminal `400`**, the
  same loud failure the runtime produces, never a silent tool-less run.
- **The `board` tool starts empty on every turn.** The eval tutor has no thread and the
  scripted history is text only (`docs/tutor-board.md`). A case can check that the tutor
  draws (`required_tools: [board]`), but a follow-up that edits an earlier drawing cannot
  be evaluated.
- **`toolCalls` is always present on a `200`** (`[]` when none), names only, so the CLI
  can tell "called nothing" from "cannot report".

### Who can reach the eval agents

- `quizEvaluator`, `evalJudge` and `evalTutor` are **never web-reachable by students**:
  the CopilotKit runtime route accepts only the one agent id a code's module declares.
  Their only callers besides `submitAnswer` are these three routes.
- The routes are gated by `requireBearerTeacher` (`lib/api-auth.ts`); the bearer channel
  has no student mode.
- Every `system` prompt comes from the **client**, assembled offline from the teacher's
  own YAML. The server-held quiz `evaluation` prompts are never involved and never leave
  the server.
- The agents are memory-less and the routes write nothing: the same privacy property as
  `submitAnswer`.

Stated plainly, each route is a **teacher-scoped, schema-constrained LLM pass-through**:
a teacher can send arbitrary prompt text through it. That is accepted under this repo's
trust model (teachers already author every prompt the app runs); it is a deliberate
property, not an oversight.

### The CLI/server version check

The prompts are assembled from the `lib/**` builders **frozen into the published CLI**,
so a stale binary can certify prompts the server no longer sends. Before the first call
`eval` compares its version with the `cliVersion` of the unauthenticated
`GET /api/version`. CLI and server share this repo, so that field is the CLI release
matching the server's code.

It is strictly **advisory**: a mismatch, or an answer that cannot be verified, prints one
stderr warning (also off a TTY, so it survives in a CI log). Nothing is retried or
aborted and the exit code is untouched. An absent `cliVersion` still warns: "could not
check" must not look like "checked, fine". The check is eval-only because this is the
one command where prompt drift corrupts the result.

## The judges

The eval's `expect` gates the quiz **verdict**, but broken **feedback** (praise on an
`incorrect` verdict, wrong language, a leaked rubric) ships silently underneath it. The
judge closes that gap with **no teacher authoring**, because:

> **The specification for good output already exists: it is the system prompt the model
> ran with.**

So the judge audits each output for compliance with that prompt (the grading prompt, or
the tutor's own system prompt), which the CLI already assembles byte-identically offline.
There is deliberately no teacher-authored judge guide. For the tutor kind, the per-case
`grading_instructions` are the one thing added on top.

`lib/quiz-feedback-judge.ts` and its sibling `lib/tutor-judge.ts` are the one definition
of each judge surface (taxonomy, system prompt, subject builder), CLI-bundled and
grep-guard pure. The criteria definitions and the guardrails (do not re-judge the verdict
or the pedagogy; when in doubt it is ok; no `ok` boolean, so flagged means a named issue)
live **in the prompts**, not in code comments, so the two cannot drift. Each judge's unit
test asserts its prompt names every criterion.

Tutor-specific omission rules, so the judge cannot invent expectations nobody stated:

- A case without `grading_instructions` drops `fails_expectations` from that request's
  `criteria`, and its subject carries no instructions block.
- The subject's tools block is **evidence, not a criterion** (whether a required tool ran
  is decided deterministically by the runner); it lets `grading_instructions` talk about
  tool behaviour. It is omitted when the tutor has no `tools:` grant or the server
  reported no tool calls.

**The judge endpoint is kind-agnostic.** The judge prompt, the subject AND the criteria
all arrive in the request body, and the criteria become the structured-output enum. The
model can never name a criterion the caller's report cannot render, and a further eval
kind reuses `POST /api/eval/judge` and `evalJudge` with **zero server change**.

### Which model judges

- The judge pair (`--judge-llm-provider` / `--judge-llm-model`) is **strictly
  both-or-nothing** (the `effectiveLlm` rule, `docs/ai-models.md`). Combining any judge
  flag with `--no-judge-feedback` is a usage error: the CLI names the contradiction
  instead of silently honouring one.
- Without a judge pair, the judge uses the **effective generation spec** (the file's
  `llm`, reasoning level included, or the `--llm-*` override). A judge pair replaces it
  wholesale, dropping the level; `--judge-llm-reasoning` overrides only the level.
- Judge strictness varies a lot by model. Observed: a small grader judging itself flags
  noise, while a strong judge over the same grader is accurate. The recommendation is a
  strong judge, and the resolved judge spec is recorded in every judged report (`llm.judge`),
  because two runs are only comparable when it matches.

### Report-only, and how it degrades

A flag changes **nothing** about `status`, `passed` or the exit code, the same standing
`unstable` has. Gating is a per-kind policy, and both kinds are report-only: for the quiz
kind the verdict gates underneath; for the tutor kind the exit code reflects **run health
only**, and the Markdown report is the deliverable.

- A case is `feedbackFlagged` (and `toolsFlagged`) when **any** repeat collected an
  issue. No majority vote: one bad output in three is exactly the signal `--repeats`
  exists for. The JSON keeps the name `feedbackFlagged` for both kinds (one shape).
- Quiz feedback is judged against **that repeat's own verdict**, never the case
  majority: an outvoted repeat's feedback is consistent with the verdict it got.
- A judge call that exhausts its retries records `judgeError` on that repeat. Judge
  errors **never** make a case `errored`; the generation succeeded.
- **Degrade, don't abort**: 3 consecutive failed judge calls stop judging for the rest of
  the run (all files) with one stderr warning and `judging: "degraded"`. Generation
  continues: a down judge model must not cost a long grading run.

Judging roughly **doubles** the LLM calls, so the scope line printed before the first
call shows both counts, one line per kind present ("cases" and "conversations" are
different units; their sum would be meaningless). `--no-judge-feedback` is the cheap
smoke-run mode.

## Failure policy

| Situation | Behavior |
| --- | --- |
| HTTP 5xx, or a network failure | **Retry** with linear backoff (`cli/src/retry.ts`) |
| Any 4xx (bad body, unavailable provider, unknown model) | **Terminal**: retrying cannot help |
| 401 / 403 / not signed in | **Abort the file's run** with one message; a batch goes on to its next file, which fails the same way. Token expiry mid-run is real; hundreds of per-case auth errors would be useless |
| A case that exhausts its retries | `errored`; the run continues |
| A tutor case with `required_tools` whose `200` has no `toolCalls` | `errored`, terminal (see `required_tools`) |
| 3 consecutive fully-errored cases | **Circuit breaker**: abort. A down server fails the run in seconds, not after every case's full retry budget |
| A judge call that exhausts its retries | `judgeError`; never `errored`, never a gate |
| 3 consecutive failed judge calls | **Degrade**: judging stops, generation continues |
| Cases never attempted after an abort | `skipped` (empty `repeats`), distinct from `errored` so an aborted run reads "9 errored, 243 skipped". Skipped cases fail the exit code (the run is incomplete) but stay out of the mismatch listing |

A provider the deployment cannot serve, and a model or deployment name that does not
exist, are both a terminal `400` with the reason, so a run fails fast instead of burning
the retry budget on every case. Rate limits, timeouts and outages stay retryable `502`s,
and so does an upstream `401`/`403`: that is the provider refusing the **server's**
credentials, and the message says the fault is server-side. Messages stop at the
upstream status and code; the endpoint URL goes to Application Insights only, and the
provider's own prose goes nowhere (`lib/llm/upstream-error.ts`).

### Troubleshooting a run-wide failure

When **every** case errors at once, suspect the server, not the rubric. The non-obvious
one: a server without the eval routes answers through its cookie gate with a sign-in
page, which the CLI reports as "not a grading verdict, it may not offer
`/api/eval/grade`". `whoami` succeeding proves nothing here, because the bearer channel
and this route are separate surfaces. The other causes are the terminal `400`s and the
auth abort above. The cheapest diagnostic is a **1-case smoke run**.

## Report semantics

A **case** is one unit of the file: for a quiz one golden answer
`(questionId, answerIndex)`, for a tutor one conversation. Repeats (`--repeats N`) are
**observations** of a case.

### Quiz

- The case **verdict** is the **majority** over its successfully graded repeats. A tie
  passes only if **every** tied verdict is expected.
- A case attempted with zero verdicts is `errored`; a case never attempted (the run had
  aborted) is `skipped`.
- `totals`, the mismatch list, the confusion matrix, the false-correct rate and the
  **exit code** are all over CASE verdicts. Per-repeat gating would make `--repeats 3`
  strictly harsher than `--repeats 1` and the majority vote decorative.
- Per-repeat rows stay in the JSON as detail. `unstable` (cases whose repeats
  disagreed), `feedbackFlagged` and `judgeErrored` are reported and never gate: grader
  nondeterminism is the interesting `--repeats` signal, not a failure.
- The confusion matrix row key is the **canonical** expected set (deduped and sorted in
  verdict order, `normalizeExpect` in `lib/eval-schema.ts`), never the first-listed
  verdict, so the author's list order cannot change the matrix.
- The **false-correct rate** counts cases whose expected set excludes `correct` but got
  `correct`, the dangerous direction. Its denominator is **all** such cases, errored ones
  included, so failures cannot game it.
- **Exit code**: `0` only when every file is valid AND `failed = 0` AND `errored = 0`
  AND `skipped = 0`. An aborted, incomplete run must never read as a pass. The JSON's
  top-level `passed` (and each file's) is computed by the same `batchPassed`, so a script
  never re-derives the rule.

### Tutor

- Case statuses are `ok` / `errored` / `skipped`. There is no `passed`/`failed`, majority,
  confusion matrix, false-correct rate or `unstable`. The JSON's kind-agnostic fields
  report `0`, and the renderers print an em dash: "no such measurement" must never read
  as "measured zero".
- **Exit code**: `0` iff every file is valid AND `errored = 0` AND `skipped = 0`. Neither
  kind of flag gates.

### Token usage

Usage from generation and judge calls is summed into **one bucket** per file and across
the batch; one eval run is one cost. It covers **successful calls only**: errored calls
and attempts a retry threw away spent tokens nobody reports, so every total is a **lower
bound**. A server that sends no `usage` contributes nothing, and the reports then print
no token line rather than zeros.

### The Markdown report (`--report <file.md>`)

`cli/src/report-md.ts` is a pure renderer over the same batch result `--json` emits,
written for a teacher; its header comment states its layout rules (one layout for single
file and batch, details only for what went wrong, teacher text treated as data). Rules a
change must keep:

- **The Flagged column**: a count means "checked", an em dash means "not checked". A file
  with no judgment at all (judging off, or degraded before that file) shows a dash;
  "never judged" must never read as "found clean" (`anyJudged` in `cli/src/eval-run.ts`).
- **Missing tool totals** follow the same rule: shown only when some case declares
  `required_tools`, so a run that checked no tool never prints a reassuring `0`
  (`anyToolsRequired`). Extra tool calls appear as plain information, never as a problem.
- The header names the **judge pair only when it differs** from the generation pair.
- Flagged output gets its own section per file ("Flagged feedback", "Flagged
  responses"), kept apart from the mismatch sections because those cases usually
  **passed**. The tutor's "Missing tool calls" section likewise. Teacher guide chapters
  describe these section names.

## Multi-file (batch) runs

`eval` takes several files in one invocation: a pure CLI-side loop, the server contract
unchanged. Files may mix kinds; each runs through its own kind's runner
(`evalRunners`).

- **Globs**: an argument that is not a URL and contains glob magic is expanded by the
  CLI (`fs.globSync`, sorted), so a quoted `**` works in every shell. A pattern matching
  zero files is a hard failure (almost certainly a typo, and evaluating nothing would
  exit `0`); duplicate sources are dropped with a warning.
- **Check all, then run**: every file is checked up front. An invalid file becomes an
  `invalid` entry and the run continues (per-entry isolation, as in `codes sync`). Only
  when **no** file is usable does the run end before any HTTP call (JSON on stderr,
  exit 1).
- **Sequential files, concurrent cases**: `--concurrency` bounds cases within the current
  file, so server load equals N separate invocations.
- Progress goes to stderr only; the scope line comes before the first call, so a teacher
  about to fire hundreds of LLM calls sees the number first.
- The confusion matrix and false-correct rate stay **per file**: mixing verdicts across
  unrelated quizzes is meaningless.
- **Durability is per process**: stdout, `--out` and `--report` are written once, after
  the last file, so an interrupted run leaves nothing. There is deliberately no
  incremental flush or resume; the batch is a pure function of its inputs, so recovery
  is "split the batch and re-run one part".
- **`--json` / `--out` always carry the batch shape** (types in `cli/src/eval-run.ts`),
  single file or not, so scripts never branch and a glob's match count cannot change the
  contract.
- **`judging` is the one field to branch on.** With `"on"` or `"degraded"`, every repeat
  carries `judge`: an object, or `null` for "no judgment" (`judgeError` says why when the
  call failed). With `"off"`, the per-repeat `judge` key and `llm.judge` are absent: a run
  that made no judge call must not advertise judgments or a judge model.

## Comparing models: the run override

`--llm-provider` / `--llm-model` is **strictly both-or-nothing** (the `effectiveLlm` rule,
`docs/ai-models.md`) and replaces the target's `llm` block **wholesale** for the whole run
(every file, either kind), dropping the file's reasoning level unless restated.
`--llm-reasoning` is an independent axis: alone it keeps the file's pair, with the pair
flags it completes the replacement. The JSON records `llm.overrides` whenever the
effective spec differs from the file's in any part, so even a level-only run reads as a
comparison run.

- The override is purely client-side: the endpoints take the pair in every request body,
  availability-gated by `providerUnavailableReason`.
- An eval override is **not** a code's stored per-code LLM override (`novedu_codes`): an
  eval describes a FILE, the same rule as the prompt dump (`docs/cli-prompts.md`).
- The judge flags are independent: overriding the grader does not change who judges
  beyond the judge following the effective spec, and overriding the judge does not change
  who grades.

## Caveat: what you evaluated is what you must publish

A passing eval certifies the **local file it ran on**, not the app-hosted copy a live
code serves; publish the same file after a green run. An override run certifies the
**override pair**, not the file's `llm`.

## Usage metering

Gradings, tutor generations and judge calls are metered under the pseudo-code
**`cli-eval`** and module **`eval`**, with the teacher as the user
(`docs/usage-metering.md`), landing in the same buckets on purpose. `cli-eval` is not a
`novedu_codes` row; it shows up as its own group in the usage dashboard.

## Tests

Every layer but `e2e/eval-judge.live.spec.ts` is hermetic. The fake grader, tutor, judge and version routes
live in `test-fixtures/serve.mjs` (its comments describe the markers and failure
injection).

- The judge's degrade breaker is covered only by unit tests (`cli/src/eval-run.unit.test.ts`,
  `cli/src/commands/eval.unit.test.ts`): tripping it through the built binary would mean
  minutes of real backoff or a test-only timing override in the CLI.
- `e2e/api-gate.spec.ts` proves, in CI, that the `api/eval` exclusion in `proxy.ts` still
  lets each eval route answer `401` itself (not a sign-in redirect) and that a
  non-teacher token gets `403`.
- `e2e/eval-judge.live.spec.ts` is the one eval spec tagged `@live-llm` (local only): whether a real
  judge flags planted violations and leaves good output alone cannot be faked, and
  `evalJudge` has no other real-backend coverage. It matters most for the tutor kind,
  where the judge is the only check.

## Deferred (deliberately)

"Prove it works, add stability and complexity later." Not built, and not missed yet:

- a DB-backed queue + run history + `eval status/results/delete` (the stateless design
  was chosen over it on purpose);
- eval kinds for `writing` / `coding` (the `evalRunners` registry is keyed by kind);
- for the tutor kind: full-replay and judge-every-prefix modes, and image-input
  conversations; for `required_tools`, a `forbidden_tools` counterpart, call counts,
  ordering and argument/result assertions;
- image-input (photo answer) cases, and judging their feedback;
- gating on the judge (`--gate-flags` / `--gate-feedback`), a per-file
  `feedback_criteria` field, per-conversation judge criteria, cross-file judge analytics;
- bare directory arguments with implicit `*.eval.yaml` discovery (globs cover it),
  cross-file parallelism, a combined confusion matrix across files, per-file `--out`
  splitting.
