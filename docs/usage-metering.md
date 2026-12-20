# Usage metering

Per-hour usage accounting: token counts, tool calls and discrete activity counts,
attributed **either** to a code **or** to a user, never both at once. It backs cost
and operational monitoring now and per-student token quotas later.

Readers: `usage_by_code` feeds the teacher usage dashboard at `/usage`
(`docs/dashboard.md`) and the teacher's start-page facts; `usage_by_user` is read
for personal progress (`docs/home.md`) and podcast limits (`docs/student-media.md`). Anything else
queries the tables directly (SQL / Log Analytics).

These must hold; each is explained below:

- Two independent hourly buckets, `usage_by_code` (no user) and `usage_by_user` (no
  code, no module, no provider/model). **Never** a `(user × code)` row (The two
  tables).
- Ids and counts only: the exporter never reads span `input`/`output` (The
  observability exporter).
- Usage rows are never deleted, not even with their code (The two tables).
- `lib/usage-store.ts` is the only writer, never throws, and writes off the response
  path (The write seam).

## The two tables

`novedu_usage_by_code` (key `code, hour`, plus a denormalized `module`) and
`novedu_usage_by_user` (key `user_id, hour`) are stored independently. There is
deliberately no `(hour × code × user)` fact table.

The app is anonymous by default (`docs/codes.md`). Storing "user X used N tokens on
code Y" would recreate exactly the user↔code link the anonymity invariant forbids.
Storing "user X used N tokens this hour" meters the student for a future quota
without revealing which activity they did. So the runtime knows the student's user
id even for an anonymous code, but stores it only against an hour bucket. The
trade-off: "student X's usage on code Y" is unanswerable, by design.

- The activity counters (`quiz_answers`, `writing_saves`, `coding_requests`,
  `board_drawings`) reveal only the *kind* of activity in an hour. That is accepted.
- `provider` and `model` exist on `usage_by_code` only. On `usage_by_user` even a
  coarse provider signal would hint which activity a student did.
- `hour` is the UTC top of the hour.
- No foreign keys. Rows are never deleted: not by garbage collection, and not when a
  teacher deletes a code (`deleteCodeRows` in `lib/code-stats-store.ts` leaves both
  tables alone). The dashboard keeps showing a deleted code's past cost.

## The write seam

`lib/usage-store.ts` is the only writer of both tables. Like
`lib/user-chat-store.ts` it never throws: a failed upsert goes through
`reportStoreFailure` and is dropped, so a lost increment can never break a chat, a
grade, a save or the coding proxy. All writes run off the response path (the
exporter is async, the route and action counters use `after()`, the coding tap is
fire-and-forget).

The recorders are `recordLlmUsage` (tokens and tool calls; the only one that knows
provider and model) and the `+1` counters `recordUserMessage`, `recordBoardDrawing`,
`recordQuizAnswer` and `recordWritingSave`. Each writes `usage_by_code` always and
`usage_by_user` when it has a user id (every current caller has one).
`recordYouthProtectionCheck` and `recordSpeechSynthesis` write `usage_by_code` only.

Each write is one `INSERT … ON CONFLICT DO UPDATE` that adds the deltas in place, so
concurrent writers on one bucket both land. Provider and model are not increments,
and a user-message counter usually creates the `(code, hour)` bucket before the
generation finishes. So the LLM recorder COALESCE-fills a NULL: the first writer that
knows the provider wins, and a bucket straddling a republished YAML keeps its
first-seen value. That is negligible for a cost aggregate.

## Capture points

| Metric(s) | Where | How |
|---|---|---|
| tokens + tool calls: tutor, quiz discussion, writing, quiz grader | Mastra observability exporter | `MODEL_GENERATION` + tool-call spans, attributed via `requestContext` |
| tokens + coding requests: coding proxy | `app/api/coding/v1/chat/completions/route.ts` | taps the passthrough response for the `usage` chunk; `coding_requests` `+1` per metered response |
| tokens: CLI evals | `POST /api/eval/grade`, `POST /api/eval/respond`, `POST /api/eval/judge` | the exporter path, tagged with the `cli-eval` sentinel below |
| user messages | CopilotKit route (`run`) and `POST /api/chat` | `after()` → `recordUserMessage` |
| board drawings | `meterBoardDrawing` (`app/mastra/tutor-tools.ts`) | `recordBoardDrawing`, `+1` per successful `board` call in a conversation; a run without a thread (the eval tutor) counts nothing |
| quiz answers | `submitAnswer` (`lib/quiz-actions.ts`) | `after()` → `recordQuizAnswer` on a successful grade |
| writing saves | `saveWriting` (`lib/writing-actions.ts`) | `after()` → `recordWritingSave` after a successful save |
| quiz audio characters | `generateAudio` (`lib/speech/quiz-audio.ts`) | `recordSpeechSynthesis` per synthesis Azure answered with audio (Quiz audio) |
| youth protection checks + their input tokens | `screen()` (`lib/youth-protection/screen.ts`) | `recordYouthProtectionCheck` per answered check, `usage_by_code` only (Youth protection checks) |

Agent runs are attributed by three RequestContext keys (`lib/usage-context-keys.ts`,
which names the seams that set them). `usageUserId` is set for **all** codes,
anonymous ones included, because it only ever reaches `usage_by_user`.

**CLI evals** (`docs/cli-eval.md`) use a sentinel attribution: code `cli-eval`,
module `eval`, user = the teacher. All three eval routes set it, so grading,
tutor-generation and judging tokens land in the same buckets on purpose: one eval run
is one cost. `cli-eval` is not a `novedu_codes` row. Minted codes are 10 random
characters, so it cannot collide, and a teacher's eval spend shows as its own group
instead of being mistaken for a class's usage.

## Youth protection checks

Each answered check (`docs/youth-protection.md`) is one Decisions call of about 10k
input tokens; output is not charged. A check that carries a code is counted in its own
columns, `yp_checks` and `yp_input_tokens`, never in the chat token columns: a bucket's
provider and model describe the chat's LLM, and the cost cards price those columns
by that model. Blocked and observe-mode checks count, failed and skipped ones do
not (no answer, no usage). `usage_by_user` has no column for these checks;
a student quota that includes screening would add one.

## Quiz audio

Azure bills synthesized characters and reports no count per request, so
`billableCharacters` (`lib/speech/input.ts`) estimates them by Azure's rules: spaces and
punctuation count, Han characters count twice, the `speak` and `voice` tags do not count.
The sum goes to `tts_characters` under the synthetic code and module `tts`, with no code,
file, question or user. Recordings are shared by every quiz that speaks the same words,
so no code owns the cost.

A synthesis counts once Azure has answered with audio, even if storing the file then
fails, because it is billed. Playing, reusing and deleting a recording write nothing.
Azure Monitor's `SynthesizedCharacters` metric is the figure to compare with. The usage
dashboard does not show these characters.

## Student podcasts

`recordMediaSynthesis` increments `tts_characters` independently for synthetic
code and module `media-tts` and for the owner in `novedu_usage_by_user`. The user
column counts podcasts only. Charge successful synthesis even if storage fails.
Admission adds active attempts (including those waiting for Speech) and the
proposed script to each total, using 168 UTC hourly buckets for the student and
the Vienna calendar month for the stage. These are best-effort limits. Deletion
never reduces metered usage.

## The observability exporter

`app/mastra/usage-exporter.ts` is a custom Mastra `ObservabilityExporter`, registered
in `app/mastra/index.ts` with the built-in exporters disabled and the three keys as
`requestContextKeys`. It is the Mastra-native path because `@ag-ui/mastra` drops
`usage` from the AG-UI stream, so tapping the outgoing SSE would miss tokens. It
counts `MODEL_GENERATION` spans only, never `MODEL_STEP`, to avoid double-counting.

Provider and model come from the span's attributes, which rely on the named-provider
contract (`docs/ai-models.md`). An unmapped provider id is stored raw, so a rename
shows up as a new label rather than being dropped.

The exporter reads ids and counts only, never span `input`/`output` (the telemetry
no-PII rule). Mastra's auto-applied `SensitiveDataFilter` stays on; it matches
**exact** field names, so the three attribution keys survive it.

## The coding proxy

The coding route is a non-Mastra passthrough, so it meters itself: it asks upstream
for a final `usage` chunk, tees the response and reads the usage in the background.
The user id comes from the caller's personal API key (`docs/coding.md`); provider and
model come from the loaded coding YAML, as there is no span to read them from. It
writes both tables, exactly like the Mastra-backed modules. A response without a
`usage` chunk is not metered at all.

## Cached input tokens

`input_tokens_cached` counts prefix-cache hits: the model reused a cached prompt
prefix (a large system prompt plus prior turns), so a busy code often has far more
cached than new input. The providers report them as
`usage.prompt_tokens_details.cached_tokens`; `input_tokens_new` is the remainder. All
input tokens still bill; the split is for cost visibility. `output_tokens` already
includes reasoning tokens.

## Testing

The unit tests mock the executor, so the real UPSERT only runs against Postgres in
`@live-db` specs: `e2e/usage-metering.live.spec.ts` checks that one tutor chat lands
its tokens and user message in `usage_by_code`. Concurrent increments on one bucket
have no automated test.
