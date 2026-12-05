# Coding

The **coding** activity module: an OpenAI-compatible Chat Completions endpoint that
an external coding agent (e.g. [little-coder](https://github.com/itayinbarr/little-coder))
points at, so a student codes against a teacher-pinned model with the teacher's
system prompt layered on. Codes are minted, listed, edited and deleted through the
generic codes flow (`docs/codes.md`); this doc covers what is specific to coding.

Code: the coding libs (`lib/coding-*.ts`, `lib/llm/endpoint.ts`), the public routes
(`app/api/coding/**`), the student page (`app/[code]/render-coding.tsx`), the teacher
detail and shared UI (`app/[code]/_coding/**`), the descriptor
(`lib/code-modules/coding.ts`) and the `api/coding` entry in `proxy.ts`.

These must hold; each is explained below:

- The key row and the code row are both re-verified on **every** request; together
  they are the security boundary (Keys & access).
- Every rejected key gets the byte-identical opaque `401`, on both public routes,
  through the shared helpers in `lib/coding-http.ts` (Keys & access; The models route).
- Key issuance is always attributed, and only behind a visible notice (Attribution).
- The teacher's system prompt, the real model and the provider never leave the
  server (What it is; The models route).
- `lib/llm/endpoint.ts` stays side-effect-free: it never imports `app/mastra/scch.ts`
  or the prompt-fragment core (The proxy route).

## What it is, and what it is not

- **The code string is not the API key.** A teacher shares `/<code>` like any other
  code. A signed-in student who opens it gets a personal `nvk-…` key, stable across
  visits, and configures their coding agent with it plus the base URL
  (`<origin>/api/coding/v1`).
- **No in-app chat.** There is no CopilotKit runtime agent and no Mastra memory; the
  `/<code>` page only shows how to connect. Coding conversations are never stored.
- **A thin pass-through proxy, not an agent.** The route gatekeeps, appends the
  teacher's prompt, pins the model and pipes the upstream response back **unparsed**.
  Because the rest of the request body is forwarded verbatim and the response is
  never re-serialized, client-side tool calling and streaming work unchanged: the
  coding agent runs its own file-edit and run-code tools and only exchanges
  `tool_calls` / `tool` messages through the relay.
- **The model is pinned server-side.** The proxy ignores the `model` the client
  sends, so the connection page advertises one generic id (`CODING_MODEL_ID`,
  `lib/coding-connection.ts`) and the id in a client's config is arbitrary. The
  pinned model, provider and optional reasoning level are the **effective** spec
  (`effectiveLlm`: the code's LLM override when set, else the YAML's `llm:`;
  `docs/codes.md`), which drives the endpoint, the model and `reasoning_effort` pins
  and the usage tap alike.

## Keys & access (the security model)

- **Two public routes**, `POST /api/coding/v1/chat/completions` and
  `GET /api/coding/v1/models`. An external tool has no session, so both are excluded
  from the `proxy.ts` gate by one entry anchored as `api/coding(?:/|$)`, which cannot
  widen to a future `/api/coding-*` route. Both authenticate with
  `Authorization: Bearer nvk-…`, a per-user key stored in `novedu_coding_keys`.
- **Format and storage.** The key format lives in the pure `lib/coding-key.ts`
  (shared with the e2e harness). `lib/coding-key-store.ts` is the only access to the
  table and the single issuance seam: every surface mints through
  `getOrCreateCodingKey`, so all of them yield the same stable key per
  `(code, userId)`.
- **Resolution beside `checkCode`.** `lookupCodingKey` maps the bearer to its
  `(code, userId)` pair (a malformed key is a miss before any database round trip),
  then the route re-runs `checkCode(code)` exactly as every other module does:
  `401` unknown, `403` outside the window, `503` on a lookup failure, and `401` for
  a non-`coding` module. Because both stored rows are re-checked on every request, a
  closing window or a deleted code kills all of that code's keys on the next request.
- **An outage is retryable, never a bad key.** A database failure in either lookup
  is the same `503`. Only a real miss earns the `401`.
- **Opaque 401.** No bearer, a malformed key, an unknown key, a key whose code was
  deleted, a key for a non-coding code, and an activity code sent as the bearer all
  get the byte-identical body from `invalidApiKey()` (`lib/coding-http.ts`). No
  oracle distinguishes them, and a leaked code string opens nothing without a
  sign-in.
- **No revocation.** A teacher cannot invalidate one student's key. The availability
  window and code deletion are the only access control. Deleting a code drops its key
  rows in the same transaction (`deleteCodingKeysForCodes`); the accepted race that
  can leave an orphan row is described there.

## Attribution

`novedu_coding_keys` is one of the **four** sanctioned exceptions to
"`novedu_user_chats` is the only user↔chat link" (with `novedu_reports`,
`novedu_quiz_results` and the Moodle tables; `docs/codes.md`). Every key row records
the requesting user's id, and that is disclosed by a visually prominent notice
(`ATTRIBUTION_NOTICE`) on **both** issuing surfaces:

- **Student `/<code>`** (`render-coding.tsx`) mints on visit, because the visit is
  the request for a key, and shows the notice above the connection block.
  `app/[code]/page.tsx` passes the real session user id with no student-mode
  substitution, so a teacher in view-as-student mode mints under their own id and
  never fabricates a student row.
- **Teacher `/codes/[code]`** (`_coding/coding-detail.tsx`) only **reads**
  (`getStoredCodingKey`), so viewing a code never puts the teacher in its issued-keys
  list. With no stored key it shows the notice and the "Get my API key" button
  (`_coding/mint-key-button.tsx` → `mintCodingKeyAction`, `lib/coding-key-actions.ts`).
  A store error shows `KeyUnavailableNotice`, so the button is never offered on an
  unproven "you have no key". The action gates with `requireTeacherUserId()`,
  requires a real `coding` code row, deliberately skips `checkCode` (the window gates
  use of a key, not preparing one) and returns no key value: the revalidated render
  is the secret's only delivery path.

The teacher detail also lists who requested a key and when (`listCodingKeys`),
read-only. The `anonymous` flag stays frozen `true` with its narrower meaning: there
is no conversation to attribute.

**Metering.** The key resolves a real `userId`, so the usage tap writes both
independent hourly buckets, `usage_by_code` (no user) and `usage_by_user` (no code),
like the Mastra-backed modules (`docs/usage-metering.md`). Never a `(user × code)`
row. The start page reads only the session user's own key dates
(`listOwnKeyDates`), and the teacher dashboard's `keyHoldersOfTeacherStatement` is a
subselect no user id leaves (`docs/home.md`).

## The coding YAML

Authored in `/files` (kind **Coding**). The essentials are `llm.model` and
`instructions`; `provider` defaults to SCCH. Model, provider and instructions are
server-only. `lib/coding-schema.ts` is the strict authoring schema (a `strictObject`,
so it also rejects `anonymous`, which the validator seam freezes to `true` anyway);
`activities/coding/coding-yaml.schema.json` is generated from it by
`npm run generate:schemas` and guarded against drift, so never hand-edit it.
`parseCoding` (`lib/coding-yaml.ts`) is the lenient runtime read.

**Prompt fragments.** A coding YAML may declare `fragment_files:` / `text_files:`
(`docs/prompt-fragments.md`). Two coding-specific constraints:

1. Assembly happens in the load layer (`loadCoding` → `resolveCoding`), **never** in
   `lib/llm/endpoint.ts`, which stays provider-blind and side-effect-free.
2. The proxy loads the YAML **per completion request**, so fragment fetches sit on
   the streaming hot path. Hence `validateLibraries: false` and no extra passes.

## The proxy route

`app/api/coding/v1/chat/completions/route.ts` numbers its steps in comments. What an
agent must not break:

- **Order.** Bearer parse, a cheap `Content-Length` reject, then `lookupCodingKey`
  and `checkCode`, all before any YAML load or upstream work.
- **`lib/llm/endpoint.ts` is side-effect-free.** It does not import
  `app/mastra/scch.ts`, whose top-level model fetch must not run on this lean public
  path, nor Handlebars or the fragment core. `resolveChatEndpoint` starts the auth
  header acquisition early so the Foundry token round trip overlaps the body read; a
  missing env var or a failed token is a `500`, not a `502`.
- **Body.** `buildUpstreamChatBody` (`lib/coding-proxy.ts`) appends the teacher's
  prompt to the end of the client's **last** system message, so no client message
  can override it, and pins `model` (and `reasoning_effort` when the effective spec
  has a level). The endpoint's `adaptBody` hook then adjusts the provider's parameter
  dialect (Foundry renames and drops parameters its reasoning deployments reject).
  It must never touch `stream` / `stream_options`, which carry the usage tap's
  `include_usage`.
- **Response.** The upstream body and `content-type` are passed through as-is, and
  `req.signal` cancels the upstream generation when the client disconnects.
- **Errors** use the OpenAI envelope from `lib/coding-http.ts`, not
  `lib/coding-proxy.ts`: the latter is in the CLI-bundled prompt-dump closure
  (`docs/cli-prompts.md`), which has no use for `Response`s.

## The models route

`app/api/coding/v1/models/route.ts` is the sanctioned **key-validity check**: the
cheapest authenticated call, so a tool holding a stored key can prove it still opens
the activity without generating a completion.

- Its auth is **identical** to the completions route, step for step, with the same
  signals for the same states. The cheap call must never become an oracle the
  expensive one is not; a route test compares both routes' rejections byte for byte.
- On success it answers only `CODING_MODEL_ID` and touches nothing else: no YAML
  load, no endpoint resolution, no token, no upstream fetch, no metering. The real
  model, provider and prompt therefore cannot leak through it.

## Connection page

`_coding/coding-connection.tsx` renders the base URL, the viewer's key, the model id,
a ready-to-paste little-coder `models.json` snippet and a run command. Both the
student page and the teacher detail use it. Besides the viewer's own key it receives
only non-secret values from `lib/coding-connection.ts`.

## Testing

- `e2e/api-gate.spec.ts` is the only coverage of these routes in CI's hermetic
  suite: a bare request to both routes gets the route's own OpenAI-shaped `401`
  rather than a sign-in redirect (the `proxy.ts` exclusion is intact), and the two
  rejections are byte-identical.
- `e2e/coding-agent.spec.ts` drives the real `pi` coding agent (little-coder's
  engine, a pinned devDependency) through the endpoint once per provider. The SCCH
  leg is `@live-db` and runs in CI against the fake LLM; the Foundry and OpenRouter
  legs are `@live-llm` and self-skip without their env var. They mint the per-code
  LLM override and assert the upstream's own `model` field, so a silent fallback to
  the YAML default fails.

## Not built

There is no key revocation, no per-key rate limiting and no per-user quota. A quota
would need its own write path: per-student-per-code numbers cannot be reconstructed
from the usage tables, since `usage_by_code` has no user and `usage_by_user` has no
code. A student CLI route for fetching a key would mint through the same
`getOrCreateCodingKey`, so web and CLI would yield the same key.
