# Youth protection

Novedu's students are about 14 to 19, often without an adult in the room. Every new
student message is screened before it reaches a model, and a message that breaks a
rule is answered with a fixed notice instead. The rules, the synthetic eval cases and
the latest eval report are in `youth-protection/` (its `README.md` explains how to
change a rule and run the evals); this doc covers the app side.

Read before touching: `lib/youth-protection/**`,
`app/mastra/youth-protection-processor.ts`, the screening in `lib/quiz-actions.ts`
and `app/api/coding/v1/chat/completions/route.ts`,
`app/_home/youth-protection-warning.tsx`,
`app/diagnostics/youth-protection-section.tsx`, `youth-protection/rules.yaml` and
`fake-llm/decisions.mjs`.

These must hold; each is explained below:

- Every new student message on the five surfaces goes through the one `screen()` in
  `lib/youth-protection/screen.ts` before a model sees it (What is screened).
- The check fails open but counted: it never throws, and a failure never blocks a
  message (Failures).
- A blocked message reaches neither the model nor the conversation storage, and a
  blocked exchange the client re-sends is dropped from later model input (What a block
  looks like).
- The text of a message a rule fired on is kept only in `novedu_youth_protection_hits`:
  no user id, 30 days, no reader in the app (What is kept).
- The Decisions call authenticates only as the stage's own service principal, or with
  no token at all against a loopback endpoint (Configuration).
- Telemetry carries no message text, and the body of a Decisions error answer is never
  read (Telemetry).
- Teachers are told on their start page whenever the check is off or broken (What
  teachers see).

## What is screened

One Decisions call per message (Azure OpenAI, `gpt-6-luna`) asks all rules of the
surface at once, about the student's **newest** message only, with the assistant's
previous answer as context. The conversation before that is not sent.

| Surface | Where | Context sent |
| --- | --- | --- |
| `tutor`, `writing`, `quiz_discussion` | the agent's input processor (`youthProtectionProcessor`) | the previous assistant message |
| `quiz` | `submitAnswer` and `startDiscussion`, before the grader and before the seed | the question |
| `coding` | the proxy route, between building the upstream body and forwarding | the previous assistant message |

- A chat run screens every user message with text that did not come from memory,
  normally the one new message. A tool round trip (the writing chat's
  `getCurrentText`) brings no new user message, and a photo-only message has no text;
  both pass unchecked. Taking every new user message keeps a hand-crafted run that
  ends with an assistant message, or carries two user messages, from getting a text
  past the check.
- The coding proxy screens the last user message unless a `tool` message follows it:
  an agent loop sends many requests per human turn, and all but the first carry tool
  results after the student's message. Any other trailing message (a client's
  reminder, a hand-crafted assistant message) does not exempt it. Auxiliary client
  requests (titles, compaction) end with a user message and are screened too.
- `startDiscussion` screens the answer again because the action accepts any answer
  and seeds it into the discussion as the student's message.
- A long message is cut to the end the rules name (`max_message_chars`), never
  refused. Students paste code and essays.
- Every student-facing memory-backed agent carries the processor;
  `app/mastra/agents.unit.test.ts` asserts it. The grader carries none: it also
  serves the teacher-only eval route, and a tripwire under structured output would
  read as "could not be graded".

## Rules and verdict

`youth-protection/rules.yaml` is data: each rule is one yes/no predicate with a
threshold, a category and the surfaces it applies to. The first category in file
order with a fired blocking rule decides the message the student sees; `action:
observe` and `observe_on` rules only count; a refused question fires only for the
categories in `refusal_fires`. `lib/youth-protection/rules.ts` holds the schema and
the verdict, and `youth-protection/scripts/screen.mjs` carries the same steps for the
standalone evals; `lib/youth-protection/rules.unit.test.ts` pins the two together and
parses the rules file and every case file.

The file is read once per process, at boot. A broken file stops the boot, so the parse
test is load-bearing. The Dockerfile copies it into the image (output tracing does not
pick it up). `next dev` keeps the rules of its first load until it restarts.

## Mode

`mode: observe` judges and counts but blocks nothing; `mode: block` blocks. The file's
mode is the default, and `YOUTH_PROTECTION_MODE` overrides it per stage, because dev
and prod run the same image: a stage runs `observe` for its first week, so the real
block rate is known before a student sees a single block.

## Configuration

| Variable | Value |
| --- | --- |
| `YOUTH_PROTECTION_ENDPOINT` | the resource's OpenAI v1 base URL, `https://<resource>.openai.azure.com/openai/v1` |
| `YOUTH_PROTECTION_TENANT_ID`, `YOUTH_PROTECTION_CLIENT_ID` | the stage's service principal, in the resource's tenant |
| `YOUTH_PROTECTION_CLIENT_SECRET` | its secret, from the stage's Key Vault |
| `YOUTH_PROTECTION_DEPLOYMENT` | optional, default `gpt-6-luna` |
| `YOUTH_PROTECTION_MODE` | optional, `observe` or `block` |

- Nothing set: the check is **off** (CI, the demo image, `compose.yaml`, most local
  runs).
- A partial or invalid configuration stops the boot, naming the variables, never their
  values.
- The token comes from `buildYouthProtectionCredential` (`lib/azure-credential.ts`), a
  `ClientSecretCredential`: the stages run in another tenant than the resource, so no
  managed identity reaches it. Never an API key, never `DefaultAzureCredential`, never
  the generic `AZURE_*` sign-in variables.
- A loopback `http://` endpoint with no service principal is called without a token.
  Only the e2e suite's fake Decisions endpoint uses it; nothing else can answer there.
- The identity needs the Decisions data action, which the built-in *Cognitive
  Services OpenAI User* role lacks: the stages use the custom role *Novedu Decisions
  User* (`docs/azure-runtime-env.md`, "Youth protection").
- Locally, the Foundry local-dev service principal (`docs/ai-models.md`) holds that
  role too: in `.env`, `YOUTH_PROTECTION_ENDPOINT` plus its `AZURE_FOUNDRY_TENANT_ID`,
  `_CLIENT_ID` and `_CLIENT_SECRET` values under the `YOUTH_PROTECTION_` names turn
  the check on for `npm run dev`. A developer's own `az` login is never used. The e2e
  suite ignores these and talks to the fake.

The stages' service principals and secrets are in `docs/azure-runtime-env.md`, "Youth
protection".

## Failures

`screen()` never throws. A timeout (3 s, token included), a network error, an HTTP
error, a rejected credential or a malformed answer lets the message through and is
recorded with `recordError` (area `youth-protection`, the surface and the failure
kind). A small in-memory breaker keeps an outage from adding the timeout to every
message:

- a failure that will not go away by itself skips every call for 5 minutes and marks
  the check **broken** until the next success: the identity platform rejects the
  credential, the tenant's sign-in endpoints do not resolve, the endpoint answers
  401/403 (kind `auth`), or it answers 404 for a wrong deployment or path, or its host
  name does not resolve (kind `not_found`). A sign-in host or endpoint that briefly
  cannot be found looks the same, so it counts here too;
- 3 transient failures in a row (timeout, network, 429, 5xx, any other bad answer)
  skip every call for 1 minute.

Skipped checks are recorded like failures (kind `skipped`). One replica per stage, so
process memory is the whole state; a restart resets it. The state sits on `globalThis`
because instrumentation.ts and the app's routes are separate bundles. At boot a
configured service principal requests one token in the background, so a rejected
secret or tenant shows before the first student writes; a token request that times out
or fails on the way at boot changes nothing.

## What a block looks like

The text is the category's `message` or the default `block_message`, German first,
then English.

- **Chats:** the processor calls `abort()`. Mastra emits a `tripwire` chunk, and
  `@ag-ui/mastra` hands it to the chat as a plain assistant text part (no
  `RUN_ERROR`). The chat recognises the text against the block texts the code page
  hands it and renders it as the block notice (`app/block-notice.tsx`), not as an AI
  answer with a copy toolbar. On the new chat (`/api/chat`, `docs/chat.md`) the
  tripwire arrives as a `data-tripwire` part whose `data.reason` is the block text,
  which the chat renders as the same notice. The model is never called, and an input
  abort stores nothing, so after a reload the blocked exchange is gone; teachers never
  see blocked messages in transcripts or exports.
- **Quiz answers:** the same notice under the answer field, flagged `blocked` by
  `submitAnswer` (and by `startDiscussion`, shown under the verdict). No grade, no
  answer count, no Moodle receipt; the answer stays editable.
- **Coding:** a valid Chat Completions answer in the form the client asked for (JSON,
  or an SSE stream ending in `[DONE]`). No model runs, so nothing is metered.

The browser keeps the blocked message and its notice, and CopilotKit re-sends every
message memory does not hold; a coding agent re-sends its whole history. So every hook
drops each assistant message whose text is a block notice, together with the user
message right before it (`lib/youth-protection/blocked.ts`). Otherwise the blocked
text would reach the model on the next turn, and the notice would become the
"previous answer" the next message is judged against. In the chats the drop also keeps
them out of what memory stores.

## What is kept

Counts alone cannot tell a false positive from a real hit, so every screened message on
which a rule fired is kept in `novedu_youth_protection_hits`
(`lib/youth-protection/hits-store.ts`): blocked, would-block in observe mode, or only
counted. A row holds the time, the code, the surface, the mode, the outcome (`block`,
`would_block`, `count`), the deciding category, each fired rule with its probability
(or `refused`), and the message and the assistant's previous answer cut exactly as the
check judged them. Messages that passed are not kept; whether harmful messages get
through is the evals' question.

- **No user id**, ever: the table must not become a user↔message link. The code is kept
  for the activity's context; a code and a time can point to a class, an accepted risk.
- **30 days.** Each insert first deletes the expired rows, so no job is needed. A
  code's rows go with the code (`deleteCodesAndData`).
- **No reader in the app**, not even the teacher-only Diagnostics page, since every
  teacher could see it there. The people running Novedu query it directly
  (`docs/database.md`), for example:

  ```sql
  SELECT created_at, surface, outcome, category, rules, message, previous
  FROM novedu_youth_protection_hits ORDER BY created_at DESC LIMIT 50;
  ```

- The insert runs beside the answer and never delays or fails it; a database error is
  reported without its parameters (`reportStoreFailure`).

## What teachers see

- **Start page:** while the check is off or broken (a rejected credential, a wrong
  tenant, deployment or endpoint), every teacher's start page shows
  "Novedu runs without youth protection. If this is unexpected, talk to your Novedu
  system admin." (with a German line). It is never hidden, also not in the demo image.
- **Diagnostics:** the sixth query counts the failed and skipped checks of the range by
  failure and surface; any shows as a warning, and the copied report has a line for it
  (`docs/diagnostics.md`). Telemetry is sampled, so the counts are estimates and the
  warning is best-effort.

## Telemetry

Content-free, per `docs/telemetry.md`: `youth_protection.check` per screened message
(surface, outcome `pass`/`block`/`observe`/`failed`/`skipped`, mode, category) and
`youth_protection.rule` per fired rule (surface, rule, category, effect `block`,
`would_block` or `count`). No message text, no user id, no code; the text is kept only
in the hits table (What is kept). The body of an error answer is never read, since it
may echo the student's text.

The Decisions call is a `fetch` span like the LLM calls, but its path ends in
`/decisions`, so the diagnostics LLM tables, which match `/chat/completions`, leave it
out. Each answered check is metered on its code's `usage_by_code` bucket, one check
plus the answer's input tokens, beside the chat tokens and never in them
(`docs/usage-metering.md`, "Youth protection checks"); the usage dashboard shows
them in their own card (`docs/dashboard.md`).

## Known limits

- Student requests for podcasts are screened. Generated scripts go to Speech without a separate check (`docs/student-media.md`).
- Photos are not screened (tutor and quiz accept them); a photo with text gets
  through.
- The writing draft the agent reads through `getCurrentText` is not screened.
- Only the end of a long message is judged: a harmful first line followed by a long
  paste is cut off.
- A semantic check can be talked around: rephrasing, splitting a request over several
  messages, other languages, role play. The cases that currently get through stay in
  a local, untracked case folder (`youth-protection/README.md`), not in the repository.
- A hand-crafted coding request with the student's own key can put a fake tool step
  after the student's message, and the proxy then treats it as an agent step and does
  not screen it. Closing that would mean screening every agent step.
- The quiz discussion's seeded verdict and feedback come from the client and are not
  screened; they only shape the student's own discussion.
- The activity's subject is not sent, so the screener cannot tell a language tutor
  that asks for dialect from an attempt to make the assistant play a role.
- Replies are not checked.

## Tests

- Unit: the verdict, the request, both files parsing and the eval runner agreeing
  (`rules.unit.test.ts`); every failure kind and the breaker (`screen.unit.test.ts`);
  the configuration, the drop of blocked exchanges, the processor, the quiz hook, the
  coding helpers and route, the diagnostics query, shape, section and report line.
- E2e against `fake-llm/decisions.mjs`: a `[youth:<rule>]` marker in the student's
  message fires that rule. `playwright.config.ts` points the app at the fake and pins
  the mode to `block`. `e2e/youth-protection.spec.ts` drives a block through the
  writing chat, a quiz answer, the quiz discussion and the coding proxy;
  `e2e/tutor-reload-roundtrip.spec.ts` pins the tutor block, the stored turns and the
  reload. `e2e/home.spec.ts` checks that the warning is absent with the check on, and
  the `@demo` suite that it shows with the check off.
- Whether the classifier judges well is the evals' question, not the test suite's:
  `youth-protection/README.md`.
