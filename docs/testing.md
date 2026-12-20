# Testing strategy

How this repo is tested. Read it before adding a test, tagging one `@live`, or
touching the CI test jobs, `fake-llm/**` or `scripts/ci/compose-smoke.mjs`.

These must hold; each is explained in its section below:

- A test is `@live` only when its assertion truly needs real infrastructure, and then
  carries `@live` plus **exactly one** of `@live-db` / `@live-llm` / `@live-storage` /
  `@live-telemetry` (Principle).
- CI is secret-free and runs only hermetic + `@live-db`; LLM-backed specs there run
  against the fake LLM (Principle; Fake LLM; CI).
- No new CI job or step: a new check goes into the existing unit suite or runs
  locally (CI).
- Security-critical pure modules (`lib/thread-token.ts`, `lib/moodle-receipt.ts`,
  `lib/moodle-launch.ts`) stay real in tests; mock the I/O seams around them
  (Testing the chat gate and server components WITHOUT infra).
- No test reads the sample activities under `activities/` (Test fixtures).
- A store test runs its real SQL on the in-memory database; races and lock
  contention are proven only by `@live-db` e2e on real Postgres (Store tests).

## Principle

Prefer fast, deterministic, **secret-free** unit and component tests. Keep full-stack
e2e for what needs the real wired-together app. A test earns `@live` **only** if its
assertion needs the live database, a real LLM, a real mounted Azure Files share or the
real App Insights query API, not merely because the code path sits behind one. Logic
that short-circuits before the runtime is built (the chat gate) or pure-prop rendering
belongs in a fast test.

Postgres is implied at every e2e tier. Sessions are database rows, so the `setup`
project (`e2e/auth.setup.ts`) and every spec's bearer minting write
`novedu_user`/`novedu_session` rows on every run, hermetic specs included. `@live-db`
means the spec needs the database **beyond** that: it seeds or inspects the app's own
tables through `e2e/db.ts`.

The e2e tiers:

- **Hermetic** (untagged): only the dev server, the fixtures server and the fake LLM.
  **Runs in CI.**
- **`@live-db`**: reads or writes app tables. **Runs in CI** against an ephemeral
  `postgres:18` container, locally against a throwaway one (Running e2e locally). Query
  plans are never asserted: on test-sized tables the planner's choice says nothing about
  production.
- **`@live-llm`**: needs a real model or a specific provider (the provider smoke
  tests, vision, a real thinking model's reasoning stream, the health probe, the
  coding-agent override legs, the eval judge probes). **Local only**: CI has no
  OpenRouter key and will not get one (`docs/ci-security.md`), Foundry needs an
  Entra identity, and SCCH is geo-blocked to Austria. Each optional provider's legs
  self-skip on its own env var (the spec headers say which).
- **`@live-storage`**: needs a real mounted share (`e2e/image-mount-smoke.live.spec.ts`,
  gated on `IMAGE_SMOKE_ROOT`). **Local only.** The rest of the image coverage
  (`e2e/image-management.live.spec.ts`) runs against a temporary root the harness
  provisions, so it is `@live-db` and runs in CI.
- **`@live-telemetry`**: needs the App Insights query API and an `az login` with
  Reader on it (`e2e/diagnostics.live.spec.ts`, `docs/diagnostics.md`). **Local only.**

Tagging:

- Every live test carries **`@live`** (so `--grep @live` runs them all) **plus exactly
  one** tier tag. A `@live-llm`, `@live-storage` or `@live-telemetry` test does NOT
  also carry `@live-db`, even though it uses the database: the DB is implied, and a
  `--grep @live-db` run must never select it.
- Every other LLM-backed spec runs against the fake LLM and is tagged by what it
  needs beyond it: `@live-db` when it touches app tables, otherwise untagged.
- CI runs `npm run test:e2e:ci`, which inverts `@live-llm|@live-storage|@live-telemetry`.
  Real credentials (Azure Postgres, an LLM provider, a mounted share, App Insights) never run on
  a fork `pull_request`.

## Layers & tools

Where a test goes:

- **Unit** (Vitest project `unit`, Node): `*.unit.test.ts(x)` beside the code it
  tests, CLI ones included (`cli/src/`). A unit test that needs a DOM declares
  `// @vitest-environment jsdom`; real browser behaviour belongs in a component test.
- **Store** (same project): `lib/*-store.unit.test.ts` run the store's real SQL on an
  in-memory Postgres ("Store tests" below).
- **Repo-wide guards** (same project): `tests/unit/*.unit.test.ts`, for rules that
  span the tree rather than one module (route and server-action gates, import
  isolation, schema drift, docs references, RSC boundaries).
- **Component** (project `component`, real Chromium via Playwright):
  `*.browser.test.ts(x)` beside the component.
- **CLI integration** (`cli/vitest.config.mts`): `cli/test/`, against the built binary
  and the fixtures server.
- **e2e** (Playwright): `e2e/*.spec.ts`, tiered by tag as above.

`vitest.config.mts`, `playwright.config.ts` and `playwright.live-llm.config.ts` carry
their own reasoning in comments (the browser worker cap, the run modes, the demo
switch).

**Layout tests.** The `component` project loads **no global CSS**: tests see the UA
stylesheet plus inline styles, which is enough for behaviour. A test that **measures
layout** (sizes, positions, wrapping, overflow) imports `@/app/globals.css` itself;
without it the UA's own rules (e.g. `dialog { height: fit-content }`) can satisfy a
geometry assertion vacuously. It stays a per-file opt-in: Tailwind only generates
utilities used in `app`, `components` and `lib`, so a class that appears only under
`tests/`, `e2e/` or `test-fixtures/` compiles to nothing, and harness geometry uses
inline styles (`docs/styling.md`). Prove a new layout assertion is non-vacuous:
reintroduce the fault it guards and watch it fail.

## House conventions

- **Every test starts clean.** `vitest.config.mts` resets mock call history,
  `vi.stubEnv` and `vi.stubGlobal` before each test; no file resets them itself.
  Mock **implementations** are not reset, so a default that some test overrides
  belongs in `beforeEach`.
- **Env only through `vi.stubEnv`**, never `process.env.X = …` (a write survives the
  reset; `tests/test-conventions.unit.test.ts` guards this). A stub made outside a
  test or `beforeEach` (module scope, `vi.hoisted`, `beforeAll`) is reset before the
  first test: fine for a value read once at import, wrong for one read again during a
  test.
- **No assertion behind a condition.** `if (r.ok) expect(…)` skips its checks when
  `r` failed, and `expect(r.ok && r.x).toBe(false)` passes when it failed. Assert the
  shape in one go (`expect(r).toMatchObject({ ok: false, errors: [{ code }] })`), or
  narrow with Vitest's `assert(r.ok)` and then assert unconditionally.
- **Only store tests reach a database**, the in-memory one. The unit setup blanks
  `DATABASE_URL`, so a store called from any other unit test fails in `getPool()`;
  `getDb()` is lazy, so importing `@/lib/db` needs no mock.
- **Don't restate the code.** A test pins behaviour or a rule, not a constant's
  current value or a mock's return value. Share a value between client and server
  through a client-safe module rather than a test that keeps two copies in sync.
- **e2e timeouts come from the config.** A spec sets its own limit only to go above
  it (LLM round-trips).
- **e2e specs leave their rows behind.** The `setup` project sweeps `e2e-…` codes and
  files older than an hour; images are not swept.
- **One layer per contract.** Assert a rule where it is cheapest to run and add a
  slower layer only for what it alone can show (the proxy matcher, a real server
  action round trip, the built CLI binary). A bearer route's 401/403 is a row in
  `e2e/api-gate.spec.ts`, not a spec of its own.
- **Guards fail first, then are fixed.** A new guard gets checked once against the
  fault it targets. When `tests/unit/docs-references.unit.test.ts` fails, fix the doc,
  never loosen the test; a path untracked by design goes on its short allowlist.

## Store tests

A store test calls `setupTestDb()` (`tests/test-db.ts`) at module level and then
calls the store as production does: no mock of `@/lib/db`, no fake query builder.
Each test worker runs one PGlite (Postgres compiled to WebAssembly), served on a local
socket so the app's own `getPool()`, node-postgres and Drizzle run unchanged; counts
come back as strings exactly as from production Postgres. The instance loads a
template that holds the Drizzle migrations and Mastra's tables, cached under
`node_modules/.cache/novedu-test-db/` and rebuilt when a migration or the PGlite or
`@mastra/pg` version changes. Every table is emptied before each test.

- **Seed and assert through tables.** Rows go in through `tests/db-fixtures.ts` or the
  handle's `query()`, and a test asserts what the store returns or left behind, never
  the statement it built.
- **Failure paths are real.** `breakConnection()` points the pool at a closed port,
  so the next statement fails with no SQLSTATE (`sqlState: "none"` in a store
  report); a specific SQLSTATE comes from a real violation, such as a value too long
  for its column (`22001`).
- **One connection, so no races.** The pool holds one client because PGlite's socket
  multiplexer interleaves protocol messages under concurrent clients. Locks never
  contend: advisory locks, `FOR SHARE`/`FOR UPDATE` and unique-index races are proven
  only by the `@live-db` e2e specs on real Postgres. For the same reason the e2e
  suite never runs on PGlite.
- **PGlite runs a newer Postgres major than production.** A statement that works
  here can still need a newer server than production's; the `@live-db` run on
  `postgres:18` is the check.

## Test fixtures

Tests own their fixtures. **Nothing under test reads `activities/`**: that folder is
demo content, free to restructure, and (an accepted trade-off) validated by no test
or CI check; `qa.yml` and `docker-publish.yml` skip a change confined to it. The one
exception is the committed `activities/**/*-yaml.schema.json`, which the drift guard
`lib/schema-gen/generated-schemas.unit.test.ts` compares with a fresh generation.

Fixtures are deliberately **synthetic** (ids like `test-tutor`, content built from
`MARKER` strings) so they never read as real activities. Two homes:

- **Inline (unit)**: the `lib/tutors` unit tests share YAML string constants in
  `lib/tutors/test-fixtures.ts`. No files, no `node:fs`.
- **On disk (CLI and e2e)**: `test-fixtures/activities/`, served over HTTP by
  `test-fixtures/serve.mjs` so e2e runs offline. See `test-fixtures/README.md`.

The fixture models: hermetic fixtures pin a fake `model: test-model` (nothing calls an
LLM). The LLM-backed fixtures (listed in `test-fixtures/README.md`, "Models") carry a
**real** model id and name `provider: SCCH`, so the same file works against live SCCH
in real mode; the fake LLM answers any model id.

## Fake LLM

`fake-llm/server.mjs` is an OpenAI-compatible stand-in built on CopilotKit's aimock
(`@copilotkit/aimock`, exact-pinned). It never pretends to be real: its default reply
says it comes from Novedu's fake LLM. It is what lets every LLM-backed spec that does
not test a specific provider or real model behaviour run in CI.

**Two run modes; a run is all-fake or all-real, never mixed.**

| Mode | Scripts | Config | Selects |
| --- | --- | --- | --- |
| fake (default) | `test:e2e`, `test:e2e:ci`, `test:e2e:db`, … | `playwright.config.ts` | everything except `@live-llm` and `@demo` |
| real | `test:e2e:live-llm` | `playwright.live-llm.config.ts` | only `@live-llm`, against `.env`'s providers |

In fake mode OpenRouter, the default provider, and SCCH are redirected (the app
server gets `OPENROUTER_BASE_URL` / `OPENROUTER_API_KEY` and `SCCH_BASE_URL` /
`SCCH_API_KEY` pointing at the fake), and `YOUTH_PROTECTION_ENDPOINT`
points at the fake's Decisions endpoint (`docs/youth-protection.md`); no app code knows
about the fake. Fake mode never reuses a running dev server, so stop `npm run dev` first.

**What stays real:** a spec is `@live-llm` only if its purpose is a specific provider or
real model behaviour. Everything else uses the fake.

**Markers.** The fake's behaviour is driven by markers in the **last user message**,
never by a spec's wording; `fake-llm/markers.mjs` lists the rules (first match wins).
A **grader request** is recognised by its schema (a top-level `result`, as in
`QUIZ_VERDICT_SCHEMA`, `lib/quiz-verdict-schema.ts`). **A new structured-output caller
needs its own rule in `fake-llm/markers.mjs`**; until then the fake fails it loudly
with a 400.

**Fake Speech.** Quiz audio has its own stand-in (`lib/speech/fake.ts`), chosen by the
app itself: `NOVEDU_TTS_MODEL` without any other `NOVEDU_TTS_*` setting means fake
Speech, outside production only. Every text gets the same short, playable MP3, and the
markers `FAKE-SPEECH-FAIL` and `FAKE-SPEECH-FAIL-ONCE` in the spoken text make it fail.
`playwright.config.ts` pins exactly that, so no test ever pays Azure. A fake recording
lies in the cache under the real name: empty `tts/` before you switch a local setup to
real Speech (`docs/azure-runtime-env.md`, "Quiz audio").

**Container image.** `fake-llm/Dockerfile` packages the same server, its markers and the
fake Decisions endpoint (`fake-llm/decisions.mjs`) at the root `package.json`'s aimock
pin. `docker-publish.yml`'s `build-and-push-demo` job publishes it as `:fake-llm` for
`compose.yaml`, which runs it beside the `:demo` image (README, "Try Novedu locally").

**Compose smoke test.** The `demo` leg of `qa.yml`'s `prod-build` boots `compose.yaml`
on the images it just built and runs `scripts/ci/compose-smoke.mjs`. Run it locally the
same way after `docker compose up -d --wait`.

## Moodle

Moodle hand-in (`docs/moodle.md`) is tested against a **fake platform**, never a real
Moodle in CI.

- `tests/fake-moodle.ts` signs `id_token`s with its own key pair and serves its key
  set. The unit tests of the launch, the LTI routes and the receipts use it with
  **real crypto**: `lib/moodle-launch.ts`, `lib/moodle-receipt.ts` and the tool key
  stay real; only the database, the session and Moodle's HTTP endpoints are stand-ins.
- `playwright.config.ts` gives every e2e run except the demo build's a throwaway tool
  key and points the connection at `e2e/moodle.constants.ts`, so the feature is on in
  those runs. `e2e/moodle.spec.ts` is hermetic; `e2e/moodle-roundtrip.live.spec.ts`
  (`@live-db`) drives the full browser flow against the fake served over HTTP.
- A **real** local Moodle is checked only by hand, when asked, through the
  `novedu-moodle-test` skill (`.agents/skills/novedu-moodle-test/`). It is the only
  check of a real Moodle's forms, cookies and grade service.

## Demo login `@demo`

The demo login (`docs/auth.md`, "Demo mode") exists only in a demo build, so its specs
need a demo server and every other spec an Entra one. `playwright.config.ts` picks the
suite by the build's sign-in mode, read the way the app reads it:

- **Entra** (the default): everything above; `@demo` specs are excluded.
- **Demo** (`NOVEDU_AUTH_MODE=demo`): ONLY `@demo` specs, against a **production
  build** (`npm run build && npm run start`), so the build-time switch, the production
  rate limit and the real boot are what is tested. No `setup` project, no fake LLM, no
  fixtures server: the specs sign in as the seeded personas.

A local `npm run test:e2e` therefore never runs one suite against the other mode's
server. A demo run needs a database of its own (a demo build refuses a database with
Entra accounts, and vice versa) and blank Entra settings, e.g.:

```
NOVEDU_AUTH_MODE=demo AZURE_CLIENT_ID= AZURE_CLIENT_SECRET= AZURE_TENANT_ID= TEACHER_GROUP_ID= \
  DATABASE_URL=postgresql://postgres:pw@localhost:5432/novedu_demo npm run test:e2e:ci
```

The demo build overwrites `.next`. The specs are `e2e/demo-login.spec.ts` and
`e2e/demo-boot.spec.ts`. The Entra suite carries the counterpart: `e2e/sign-in.spec.ts`
asserts that `POST /api/auth/sign-in/email` answers `400 EMAIL_PASSWORD_DISABLED`. Ids
starting with `demo-` belong to the demo personas; e2e principals use `e2e-`.

## Running e2e locally

**Which database.** Every e2e run writes to the database `DATABASE_URL` names, hermetic
specs included, and Playwright loads `.env`, which names `novedu_dev` with real student
data. So start a throwaway container and export its URL first; an exported variable wins
over `.env`:

```
docker run --rm -d --name novedu-e2e-pg -p 55432:5432 \
  -e POSTGRES_PASSWORD='Test-Passw0rd!' -e POSTGRES_DB=novedu postgres:18
export DATABASE_URL='postgresql://postgres:Test-Passw0rd!@localhost:55432/novedu'

npm run test:e2e:ci                        # what CI runs
npx playwright test e2e/new-chat.spec.ts   # one spec

docker stop novedu-e2e-pg                  # also removes it
unset DATABASE_URL
```

- The app creates its schemas and tables when it boots, so an empty database is enough.
- The port is 55432 because 5432 is often taken by another project's Postgres.
- Stop `npm run dev` first: a fake-mode run starts its own server on port 3000 and never
  reuses yours (Fake LLM).
- The one test that needs `.env`'s database is the passwordless sign-in (Database
  auth-matrix): `npx playwright test e2e/db-auth.live.spec.ts`.

The full local smoke also needs `az login` and a populated `.env` for the real providers,
with the container's `DATABASE_URL` still exported: `npm run test:e2e -- --grep @live`,
then `npm run test:e2e:live-llm`.

## Scripts

| Script | Runs |
| --- | --- |
| `npm run test` | Vitest `unit` + `component` (`test:unit` / `test:component` for one) |
| `npm run test:cli` | Builds the CLI, then its integration suite |
| `npm run test:e2e` | Playwright in fake mode (with `NOVEDU_AUTH_MODE=demo`: only `@demo`) |
| `npm run test:e2e:ci` | hermetic + `@live-db` (what CI runs) |
| `npm run test:e2e:live-llm` | real mode: `@live-llm` only |
| `npm run test:e2e:db` / `:storage` / `:telemetry` | one live tier; the last two skip cleanly without their env var |
| `npm run qa` | `check`, `typecheck`, `test`, `test:cli`, `build`, `docs:build` (`qa:e2e` adds e2e) |

## DB-backed `@live-db` in CI (Postgres container)

The `@live-db` specs run on every PR and on `main` with **no secret**. The `e2e` job in
`.github/workflows/qa.yml` (reused by `docker-publish.yml`) starts an ephemeral
`postgres:18` service container with password auth; its password is a non-secret dummy
literal, which keeps the job fork-safe (`docs/ci-security.md`). The app creates its
schemas and tables at boot, so `scripts/ci/wait-for-db.mjs` only waits for the
container. The same setup on your machine: "Running e2e locally" above.

## Database auth-matrix `@live` test

`buildPoolConfig()` (`docs/database.md`) reaches Postgres either by passwordless Entra
ID (production, local dev via `az login`) or a password URL (dev/test/CI only).
`e2e/db-auth.live.spec.ts` proves the Entra path through the real seam. It **skips**
whenever `DATABASE_URL` carries a password, so it does not run in CI; every other
`@live-db` spec covers the password path there. `lib/db/pool.unit.test.ts` locks the
branch selection without a database.

## Testing the chat gate and server components WITHOUT infra

The chat runtime route and the chat page consume security-critical inputs, but their
decisions are fast to test: the gate answers 401/403/404 before any runtime is built,
and the page maps a check result to a view. The pattern (see
`app/api/copilotkit/[[...slug]]/route.unit.test.ts` and `app/[code]/page.unit.test.tsx`):

1. `vi.mock` the I/O seams: `@/lib/session` (the cookie-session gate), the `novedu_*`
   stores, `@/app/mastra`, and past the gate the CopilotKit runtime and Mastra agent
   factory. Bearer routes mock `@/auth` instead (`docs/api.md`).
2. Keep the **security-critical pure module REAL**, e.g. `lib/thread-token.ts` (the
   HMAC), so the test exercises the actual check, not a stub of it.
3. Drive real `Request` objects through the exported handler, or call the `async`
   server component and render it with `renderToStaticMarkup`; assert status, JSON or
   HTML.

This is how thread ownership, window enforcement and rejection rendering run in CI
without infra. The new chat's route has the same suite
(`app/api/chat/route.unit.test.ts`).

## The chat server

`app/api/chat/chat-server.unit.test.ts` runs the new chat's server end to end in the
unit project: the real `/api/chat` handler, the real tutor agent with its memory and
processors, Mastra's Postgres store on the PGlite test database, the real gate and the
real history load. Only the edges are fake: the session, the tutor YAML fetch
(`serverYamlFetcher`), youth protection's `screen()` and the model, a scripted
`MockLanguageModelV3` from `ai/test` returned by a mocked `resolveLanguageModel`. It
proves in seconds what the e2e journeys prove in minutes: each message stored once,
the restored history, the tripwire, reasoning for teachers only, the fixed error
text, the body rule and a run that finishes after its client went away.

Gotcha: `tests/setup.unit.ts` blanks `DATABASE_URL`, so `app/mastra/index.ts` builds
no store. The test mocks `@/app/mastra` with its own `Mastra` over `getPool()`, built
on first use: the pool exists only once `setupTestDb()`'s `beforeAll` ran. A test
waits for what the route schedules with `after()` before it reads the tables.

## Auth session minting

No auth test signs a JWT: every test-side session is a database row plus, for the
cookie channel, a cookie value signed from it. (The Moodle fake and the e2e tool key
are real key pairs; see "Moodle".)

- **e2e cookie sessions**: the `setup` project writes the two principals' rows and
  signs the cookie with better-auth's own `makeSignature` (`e2e/session-cookie.ts`);
  Playwright's `storageState` injects it like a real sign-in (`docs/auth.md`).
- **e2e bearer sessions**: `mintSessionToken` (`e2e/api-auth.utils.ts`) writes the
  same rows and returns the raw token. A spec that only mints a token (e.g.
  `e2e/api-me.spec.ts`, `e2e/api-gate.spec.ts`) stays **hermetic** despite that
  write, because it touches only the auth tables. `e2e/device.spec.ts` is
  `@live @live-db`: it drives a real device-authorization row to completion.
- **Route unit tests** mock `@/auth`'s `auth.api.getSession`
  (`tests/mock-auth-session.ts` builds the shape it resolves to); cookie-side unit
  tests mock `@/lib/session` instead.

## CI

`.github/workflows/qa.yml` is the source of truth for what runs. Every job is
**secret-free**, a hard security invariant (`docs/ci-security.md`), and no job or step
is added: CI is slow, so a new check goes into the existing unit suite (it must stay
fast) or is run locally.

Besides the unit, component, CLI and `test:e2e:ci` runs, CI proves the demo login is
build-time only (`docs/auth.md`): `scripts/ci/check-demo-markers.mjs` must find no demo
markers in the Entra build and image and find them in the demo ones, and the `e2e-demo`
job runs the `@demo` suite against a demo production build on the same Postgres
container.

## Subsystem specifics

- **Codes and the chat gate**: `docs/codes.md` ("Testing").
- **Auth and e2e session cookies**: `docs/auth.md`.
- **Telemetry**: `docs/telemetry.md`.
- **LLM diagnostics**: `docs/diagnostics.md` ("Testing").
- **Moodle hand-in**: "Moodle" above and `docs/moodle.md`.
- **Quiz audio**: "Fake Speech" above.
