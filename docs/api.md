# CLI / API bearer authentication & management API

The CLI calls management routes with a **session token as a bearer**. Coding
agents use a separate coding-only bearer, and the TypeScript playground an Entra access
token; both open only `/api/coding/activities`. Cookie sessions, teacher roles and
student mode are in `docs/auth.md`.

Read it before touching `lib/api-auth.ts`, `app/api/me/**`, `app/api/codes/**`,
`app/api/files/**` (the bearer handlers), `app/api/images/**`, `app/api/reports/**`,
`app/api/eval/**`, the public `app/api/version/route.ts` (the CLI reads it), the
shared services (`lib/code-service.ts`, `lib/file-service.ts`,
`lib/image-service.ts`), the CLI (`cli/src/auth.ts`, `cli/src/api.ts`,
`cli/src/commands/{login,logout,whoami,codes,files,images,reports,eval}.ts`,
`cli/src/conversation-export.ts`, `cli/src/generate-audio.ts`), `app/device/page.tsx`, `lib/device-actions.ts`,
or when adding a bearer-protected endpoint.

These must hold; each is explained below:

- Every bearer route gates itself through `lib/api-auth.ts` and nothing else, and
  only the `Authorization` header reaches better-auth, so a cookie never
  authenticates this channel (Server: `lib/api-auth.ts`).
- No student mode on this channel: the role is always the caller's real one (The
  model).
- Each bearer route has its own path-bounded `proxy.ts` exclusion, never a blanket
  `/api` prefix, and a row in this doc (Auth channels and routes).
- The cookie-session API routes are exactly three, plus `POST /api/chat` for as long as
  `/api/copilotkit` exists; never add another (Auth channels and routes).
- The conversation export is creator-only and carries no student identity (Auth
  channels and routes).

## The model

The CLI is not a separate credential system. It authenticates as a **better-auth
session**, obtained through the app's own OAuth device authorization flow (the
`deviceAuthorization` plugin in `auth.ts`). The token it ends up with is the same
session token a browser carries in its cookie. The server resolves the bearer with
`auth.api.getSession` on every request, so a signed-out or expired session stops
working at once, and there is no token-refresh machinery.

These are the same **fixed 30-day sessions** the browser gets (`docs/auth.md`): never
extended by use, so a machine signed in for 30 days runs `login` again, and resolving
a bearer emits no `Set-Cookie` into a bearer route's response.

- One human-assisted `novedu-cli login`, then every command runs non-interactively.
  The primary CLI user is a coding agent (`.agents/skills/novedu-tutor-cli`), so this
  is a design requirement.
- **Student mode does not exist on the bearer path.** It is a cookie, so the session
  always reflects the caller's real role.

## The device flow

`POST /api/auth/device/code` (`{ client_id: "novedu-cli" }`) starts a sign-in
attempt. The CLI sends no cookie, so better-auth's Origin check does not apply. The
response is RFC 8628 shaped (`device_code`, `user_code`, `verification_uri`,
`verification_uri_complete`, `expires_in`, `interval`); expiry and interval are the
plugin defaults. For full sessions `validateClient` requires the literal
`novedu-cli`. The verification URI is `/device`.
User codes are normalized on lookup (non-alphanumerics stripped, uppercased), so a
pasted `abcd-efgh` still works.

**Approving needs a claim step first.** Opening `/device?user_code=…` while signed in
calls `auth.api.deviceVerify` server-side, which binds the code to that user.
`deviceApprove`/`deviceDeny` refuse an unclaimed code, and a different signed-in user
opening the same link sees no buttons. Because the page calls `deviceVerify`
server-side, the plugin's per-IP rate limit on that GET never bites a real approval.

`POST /api/auth/device/token` is **JSON-only**: better-auth's router allows only
`application/json` unless an endpoint widens it, and only `/device/code` does, so a
form-encoded poll gets `415`. The CLI polls every `interval` seconds. Every error is
HTTP 400, either OAuth-shaped `{ error, error_description }` or better-auth's
`{ message, code }` for a malformed request; the CLI's parser reads both. The rules a
client must follow:

- `authorization_pending`: keep polling.
- `slow_down`: raise the interval; do not reset the expiry timer.
- `429` (better-auth's limiter, `X-Retry-After` in seconds), `5xx` and network errors:
  the code stays valid, so wait and poll again. A `429` also raises the interval.
- `expired_token` and `access_denied` are one-shot: the `novedu_device_code` row is
  deleted, so a later poll answers `invalid_grant`.
- On success, `access_token` **is** the raw session token. There is no refresh token.

Coding agents share the `coding` scope and `novedu:coding` audience
(`lib/coding-session.ts`). Each device approval belongs to a single client.
Bind redemption to the client ID stored before approval, even when two clients
have identical permissions. Keep coding clients out of better-auth's full-session
`validateClient` allowlist. A full session would also work on better-auth's own
endpoints, outside the management API gate.

Pi requests `client_id: "novedu-pi"` through the same device code endpoint.
Only `POST /api/auth/device/pi-token` can consume that grant (`lib/pi-device.ts`).
The encrypted coding bearer is valid for 30 days. Signing out of Pi removes the
local credential. It does not revoke the bearer or any personal activity key.

## Server: `lib/api-auth.ts`, the one seam

Every bearer route gates itself through this module and calls nothing else for
access (the analogue of `checkCode()` for codes). `requireBearerUser` and
`requireBearerTeacher` are the two gates; the file's comments explain the mechanics.
What must hold:

- Only the `Authorization` header is forwarded to `auth.api.getSession`. A browser
  cookie can never authenticate this channel, so a CSRF-style request from a
  signed-in teacher's browser is rejected.
- `isTeacher` is the server-owned `novedu_user.is_teacher`, recomputed from the ID
  token at every sign-in, never anything the caller supplies. An Entra groups
  overage fails closed: not a teacher (`lib/auth-entra-options.ts`).
- Every rejection is an `ApiAuthError` with a deliberately generic message. Routes
  answer it with `WWW-Authenticate: Bearer` and `{ message }`, and validation detail
  never reaches the client.

## Routes & conventions

Every **bearer** handler is `force-dynamic`, answers `Cache-Control: no-store`, and
maps a store failure (an `undefined` return) to `503`. Every failure body on this
channel, the generic 401/403 and the 500 fallback included, is `{ message }` or
`{ errors: ValidationError[] }` (the same structured detail the web forms render);
there is no third key for scripts to probe. The one exception is the raw
`GET /api/files/<name>`, whose `404` and `503` are plain text. Timestamps are ISO 8601 UTC or `null`.
Every `url` field is built from the request-time app origin (`lib/app-origin.ts`),
never the stored `origin` column, which is operator-only.

The four list routes (`/api/codes`, `/api/files`, `/api/images`, `/api/reports`) are
deliberately **unpaged**: the CLI reads each result whole, so they return every match
as a bare JSON array. The teacher list pages paginate in SQL
(`docs/filtered-lists.md`); that is a UI concern, not a wire one. Their `mine`
parameter defaults **on** (`mine=0` widens to all teachers), where `/codes`,
`/files` and `/images` spell the same narrowing `?owner=` (`/reports` uses `mine` too).

### Pagination

Only the conversation export pages, because a code's whole history must not fit in
one response.

- `limit` is server-capped; a non-integer or out-of-range value is `400`. Each request
  therefore costs at most one page of threads, and the per-conversation message cap
  bounds each thread.
- `after` is the previous response's `nextCursor`, passed back verbatim. Clients never
  build or parse it. A malformed cursor is `400`; a forged one can only move within
  the same code, which is a separate `WHERE` clause.
- `nextCursor` is on every response; `null` ends the walk. A page may hold fewer than
  `limit` items and still carry a cursor, so clients loop on `nextCursor`, never on
  the item count.
- Order is stable (thread `createdAt`, then id), so a walk never repeats or skips a
  thread that existed when it started.

### Auth channels and routes

**Cookie-session routes.** Exactly three `/api` routes use the session cookie, and
there is never a fourth: `/api/copilotkit` (the chat runtime,
`docs/chat-copilotkit.md`), the teacher-only `/api/health` probe behind the `/health`
page (`lib/health.ts`), and `GET /api/image-content/<id>` (image bytes,
`docs/images.md`). The one exception is temporary: `POST /api/chat`, Novedu's own
chat (`docs/chat.md`), sits beside `/api/copilotkit` until the CopilotKit chat is
removed, under the same gate (`checkCode()` and the thread token on every request).
It has no proxy exclusion and re-validates the session itself. A browser's
`<img src>` and `fetch` carry a cookie, not a bearer, so these stay on the cookie
channel. `/api/image-content` has **no** proxy exclusion: it sits behind the cookie
gate like a page and re-validates the session itself.

**API-key routes.** The public coding routes `POST /api/coding/v1/chat/completions`
and `GET /api/coding/v1/models` take neither a session token nor a cookie. A per-user
coding API key authenticates them, under one gate that re-verifies the key row and
the code row on every request (`docs/coding.md`).

**Coding bearer and school login.** `GET /api/coding/activities` lists the caller's
own open coding activities and personal keys. `POST /api/coding/activities` takes
`{ code }` and returns one such entry, issuing a key on first use. Both opt into
`requireBearerUser(request, "coding")`, which accepts only the two credentials below,
checks the method and path, and returns no role. They share the bounded coding proxy
exclusion. The CLI, web and coding proxy credentials cannot substitute for them.

- **Coding bearer:** Pi's credential (The device flow).
- **School login:** an Entra access token that the TypeScript playground's server gets
  for its logged-in student (`lib/coding-entra.ts`). The student has already signed in
  with the same school account, so the device flow would only ask for the password and
  an approval again. This is the one place that accepts an Entra token, for this one
  client. Everything else stays on sessions, which Novedu can end and which carry the
  server-owned role.
  - **Checks.** Signature, expiry, issuer, `aud` (Novedu's own client ID), `azp` (the
    playground's client ID, a constant) and `scp` (`coding.access`). The issuer is
    always the tenant in `AZURE_TENANT_ID`: an app registration can admit accounts
    from outside the school.
  - **User.** Only `novedu_account` with provider `microsoft` and `account_id` = the
    token's `oid`. Never match by name or e-mail, and never create a user here.
  - **Answers the playground relies on.** `401`: the token is not accepted. `403`: the
    token is valid, but the person has never signed in to Novedu. `503`: Entra's keys
    or the database cannot be reached. An outage must never become a `401` or `403`.
  - A demo build never accepts an Entra token. The token and its claims never reach
    the log or telemetry.

**Moodle LTI routes.** `GET /api/lti/jwks`, `GET`/`POST /api/lti/login`,
`POST /api/lti/launch` and `POST /api/lti/pick` are public (proxy exclusion
`api/lti(?:/|$)`). Moodle's server, or a browser Moodle sends over, calls them; they
verify Moodle's signed messages or Novedu's own signed tokens and never read or
create a session. Without a Moodle connection all but the key set answer `404`
(`docs/moodle.md`).

Besides these, `GET /api/version` and better-auth's own endpoints, there is no public
API surface. Every other route below is a session-token bearer route.

- **`GET /api/version`** (`app/api/version/route.ts`): the one public, unauthenticated
  route in this list (proxy-excluded, no gate). A build-identity probe for CD triage:
  `{ version, gitSha, builtAt, cliVersion }`, all public by construction.
  `novedu-cli eval` compares `cliVersion` with its own (`docs/cli-eval.md`).
- **`GET /api/me`** (`app/api/me/route.ts`): any valid token. Reports `isTeacher`
  rather than requiring it, as a diagnostic for misconfigured accounts. Backs
  `novedu-cli whoami`.
- **`GET /api/codes?q=&mine=&module=`** (`app/api/codes/route.ts`, teacher-only): the
  `/codes` list's filters, newest first.
- **`POST /api/codes`** (same file, teacher-only): mints a code through the same
  pipeline as the web form (`createCodeForUser`, `lib/code-service.ts`). Window bounds
  must carry an explicit offset or `Z`; a naive datetime is `400`, since it would
  otherwise be read in the server's time zone. The `llm` override and the `moodle`
  switch follow `docs/ai-models.md` and `docs/moodle.md`.
- **`GET /api/codes/<code>/conversations?limit=&after=`**
  (`app/api/codes/[code]/conversations/route.ts`, teacher-only, **creator-only**): one
  page of every conversation students had under one code, for a teacher to hand to
  an LLM; backs `novedu-cli codes export`.
  - Stricter than the role-gated web transcript pages: the token's user must be the
    code's `createdBy`, else `403`. An unknown code is `404`; existence is not secret,
    since `GET /api/codes?mine=0` lists every code.
  - Paged per **Pagination** above. The wire types are in `lib/conversation-export.ts`.
  - A conversation carries at most its **last 500** stored messages. The cap is
    applied in SQL, so one huge thread cannot exhaust server memory, and
    `truncated: true` marks a conversation whose older messages were cut (`startedAt`
    is then the first kept message).
  - **No identity** for any code: the store (`lib/conversation-export-store.ts`) never
    joins `novedu_user_chats` or `novedu_user`. Photos are replaced by placeholders
    inside Postgres, so the base64 never leaves the database.
  - Coding codes store no conversations and answer an empty page.
- **`/api/codes/<code>/generate-audio`**
  (`app/api/codes/[code]/generate-audio/route.ts`, teacher-only): the recordings of one
  quiz code (`docs/files.md`, "Quiz audio"); backs `novedu-cli codes generate-audio`.
  - **`GET`** → `{ results: [{ question, status }] }`: every question that offers audio,
    in the quiz's order, as `cached` or `missing`. It generates nothing and works with
    generation switched off.
  - **`POST`** `{ question }` → `{ question, status, characters }` with `cached` (0
    characters) or `generated` and the estimated billable ones. One question per
    request, so one failure costs one question and the caller knows which.
  - **Any teacher, not only the creator**: recordings are shared, and the preview lets
    any teacher generate them too. The quiz always comes from the stored code's URL,
    also before its window opens, so no request can name text, voices or a URL.
  - Failures: `400` for a code of another activity, an unknown question or one without
    audio; `404` unknown code; `422` the quiz does not load; `502` Speech refused or
    failed; `503` generation is off, or the storage or database does not answer.
- **`GET /api/files?q=&mine=`** (`app/api/files/route.ts`, teacher-only): active
  versions **without content**.
- **`GET /api/files/<name>`** (`app/api/files/[name]/route.ts`, teacher-only): the
  active version as raw `text/yaml`, for `novedu-cli validate` / `prompts` / `eval`.
  The gate runs before any name check or lookup, so the route is no existence oracle.
  The server's own loaders never call it; they read the database (`docs/files.md`).
- **`PUT /api/files/<name>`** (same file, teacher-only): **upsert** via
  `upsertFileForUser` (`lib/file-service.ts`). A new version is validated against the
  **stored** kind; a supplied `kind` that mismatches it fails loudly with `409`, never
  silently ignored.
- **`GET /api/images?q=&mine=`** (`app/api/images/route.ts`, teacher-only): each row's
  `url` is `/api/image-content/<id>`, which serves bytes only to a signed-in browser
  (`docs/images.md`). There is no bytes download on the bearer channel.
- **`POST /api/images/<name>`** (`app/api/images/[name]/route.ts`, teacher-only): one
  `multipart/form-data` request, no slot and no confirm step. Bounded twice: the
  envelope by a streamed counter (`lib/bounded-form.ts`), the image by the same
  `createImageForUser` (`lib/image-service.ts`) the web form uses. **Create-only**:
  images are immutable, so a taken name is `409`; replacing one is delete and
  re-upload in the web app.
- **`GET /api/reports?status=&reaction=&q=&mine=`** (`app/api/reports/route.ts`,
  teacher-only): the `/reports` inbox's filters and order, as `ReportListRow`
  (`lib/report-store.ts`). `status` defaults to `open`. An unknown `status` or
  `reaction` is `400`: scripts fail loudly where the web UI ignores it. Reports are
  explicitly non-anonymous toward teachers (`docs/reports.md`).
- **`GET /api/reports/<id>`** (`app/api/reports/[id]/route.ts`, teacher-only): one
  report. A chat report embeds its transcript as `messages`; a quiz report has no
  `messages` key (its snapshot is on the row). A malformed or unknown id is `404`.
- **`POST /api/reports/resolve`** (`app/api/reports/resolve/route.ts`, teacher-only):
  bulk resolve by id. **Resolve is the only change to a report on this channel; reopen and
  delete stay web-only**, because an agent should never destroy a student's report
  (`docs/reports.md`).
- **The three eval routes** (`app/api/eval/**`, teacher-only, `docs/cli-eval.md`).
  Each makes one model call per request and **persists nothing**, so the CLI can fan
  out and retry. Each route's doc block holds its failure matrix: `400` is terminal
  (including an unavailable provider and an upstream error that can never succeed,
  `lib/llm/upstream-error.ts`), `502` is retryable. Each answers an optional
  `usage: { input, cachedInput, output }`, omitted when the model reported none. The
  provider's free-form error text never reaches the caller or telemetry
  (`docs/telemetry.md`). Usage is metered under the `cli-eval` pseudo-code
  (`docs/usage-metering.md`).
  - **`POST /api/eval/grade`**: `{ llm: { provider?, model, reasoning? }, system, answer }`
    → `{ result, feedback, usage? }`. Runs the exact production grading path
    (`quizEvaluator`, the same call `submitAnswer` makes).
  - **`POST /api/eval/judge`**: `{ llm, system, subject, criteria }` →
    `{ issues: [{ criterion, note }], usage? }`. An empty `issues` means acceptable;
    there is deliberately no `ok` flag. **Kind-agnostic by construction**: both
    prompts and the criteria arrive in the body and the criteria become the model's
    enum, so another eval kind reuses it with no server change.
  - **`POST /api/eval/respond`**: `{ llm, system, tools, messages }` →
    `{ text, toolCalls, usage? }`, one tutor turn (`evalTutor`). `toolCalls` holds tool
    **names** only and is always present, so a client can tell "called nothing" from
    a server that cannot report calls. Real tool calls execute; that is harmless by
    construction (`docs/tutor-tools.md`).

  **The trust argument.** These routes are a teacher-scoped LLM pass-through: a
  teacher may send arbitrary `system` text. That is deliberate, since teachers already
  author every activity prompt. The prompt comes from the client so the server-held
  quiz `evaluation` prompts never leave the server, and the gate is
  `requireBearerTeacher` with no student mode. `quizEvaluator`, `evalJudge` and
  `evalTutor` are never web-reachable by students (`docs/codes.md`).

- **Proxy exclusion, per route.** A CLI has no session cookie, so each bearer route
  gets its own **path-bounded** entry in the `proxy.ts` matcher (`api/me(?:/|$)`,
  `api/codes(?:/|$)`, `api/files(?:/|$)`, `api/reports(?:/|$)`, `api/images(?:/|$)`,
  `api/eval(?:/|$)`), never a blanket `/api` prefix. Adding a bearer endpoint is a
  route gated by `requireBearerUser`/`requireBearerTeacher`, its own matcher
  exclusion, and an entry here. `tests/unit/api-surface.unit.test.ts` checks every `api/`
  exclusion is path-bounded and fails on a handler that neither calls a
  `requireBearer*` gate nor is a listed exception.
- **The service seam.** The bearer write routes and the web server actions run the
  identical pipeline through `lib/code-service.ts`, `lib/file-service.ts` and
  `lib/image-service.ts`. Auth never enters them: each channel gates itself and passes
  the verified `userId` in. Lists and reports need no service; the stores are already
  transport-agnostic.

## CLI: `cli/src/auth.ts` + commands

- The CLI knows nothing about Entra. It talks only to the server's device-flow
  endpoints, with plain `fetch`. Sessions are stored **per server origin** in
  `~/.novedu/sessions.json` (directory `0700`, file `0600`: the token is a live
  credential), so production and a dev server stay separate.
- **`NOVEDU_TOKEN`** overrides the session file with a caller-supplied token, for
  tests and CI with no browser. The server still validates it on every request, so
  this weakens nothing. `logout` deliberately ignores it and revokes only the stored
  session.
- **Management commands** (`codes`, `files`, `images`, `reports`; plumbing in
  `cli/src/api.ts`) are thin flag-to-request mappers with **JSON-only** output:
  success on stdout (exit 0), every failure (auth, network, or the server's
  `{ message }`/`{ errors }` verbatim) as JSON on stderr (exit 1). There is no
  client-side pre-validation; the server runs the same pipeline, and offline checking
  is `validate`'s job.
- Three commands are exceptions to JSON-only output: `codes sync` and `eval` print
  human reports (JSON behind `--json`), and `codes export` streams JSON Lines. Their
  hard failures still follow the rule.
- **`codes sync <registry-file>`** reconciles an activity registry
  (`docs/registry.md`) in one run. It adds no route: matching is client-side over the
  listing, and one entry's rejection is reported in the run's report, not fatal.
- **`codes export`** (`cli/src/conversation-export.ts`) walks the export route to its
  `null` cursor and writes JSON Lines.
- **`codes generate-audio`** (`cli/src/generate-audio.ts`) is one `GET` for what is
  missing and then one `POST` per question, one after the other. A failed question does
  not stop the rest; a rejected sign-in does. The one report lists every question, on
  stdout when all worked, otherwise on stderr with exit 1. `--question` skips the `GET`,
  since the server reuses an existing recording anyway.
- **`images upload`** never sets `content-type` itself, so `fetch` adds the multipart
  boundary.
- **`reports`** drives the triage loop (`reports list` → `reports show <id>` → fix the
  YAML → `files upload` → `reports resolve <id…>`; `docs/reports.md`). Reopen and
  delete are web-only.
- **`eval`** makes many requests, hence its human report. It probes
  `GET /api/version` first and warns when the server's `cliVersion` differs or cannot
  be read; this is advisory and never changes the exit code (`docs/cli-eval.md`).
  It tells "retry", "skip this item" and "abort the run" apart through the `status`
  and `authFailed` markers `performApiRequest` sets (`cli/src/api.ts`).
- **`login`** first checks any stored session silently and answers
  `already-signed-in` (exit 0), so an agent re-running it never blocks. It stores the
  new token **before** probing for the display name, so a probe hiccup cannot orphan
  a 30-day session. A stored session it cannot check because the server is
  unreachable aborts instead of starting a second device flow; `fetchIdentity`
  (`cli/src/auth.ts`) keeps "rejected" and "unreachable" apart for this.
- **`logout`** revokes the session server-side on a best-effort basis and always
  removes the local token, so a down network never leaves a stale credential.

## Testing

Hermetic, with validation kept real (`docs/testing.md`).

- Route unit tests keep the auth gate real: they mock only `auth.api.getSession`
  (`bearerSession` in `tests/mock-auth-session.ts`) and the stores underneath.
- The e2e specs (`e2e/api-*.spec.ts`) run with an empty cookie state, which also
  proves the proxy exclusions: a regression turns the expected 401 into a sign-in
  redirect. Tokens come from `mintSessionToken` (`e2e/api-auth.utils.ts`), a real
  session row, so there is no test seam on this channel.
- Every bearer route needs a row in the table-driven `e2e/api-gate.spec.ts`;
  add the row with the route.
