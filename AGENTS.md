<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Global rules

- Do **not** push to GitHub unless the user explicitly asks.
- `CLAUDE.md` is a symlink to **`AGENTS.md`** — edit `AGENTS.md`.
- ALL documentation (`docs/**`, `teacher-docs/**`, READMEs, activity guides) describes the **current state only** — no change history, no migration notes, no version-gated remarks ("needs ≥ x", "since version y"). The app is an MVP under heavy development; assume the latest app and CLI are what everyone runs. Describing a live compatibility *mechanism* is fine (e.g. "an outdated CLI rejects unknown provider names — use `npx @novedu/cli@latest`"); naming versions is not.
- `docs/` holds what the code cannot say: rules that must hold, the decisions behind them, and gotchas. Update a doc when one of those changes — not to narrate a change. Detail about how one file works belongs in a comment in that file.
- `presentations/` collects talks given about Novedu (`YYYY-MM-DD-<event>-<title>`, Markdown source + PDF). They are dated snapshots, not documentation — never update them to match the code, and never treat them as a source of truth about the app.
- Load the **`mastra`** skill before any Mastra work; never rely on cached APIs. Register every agent/tool/workflow/scorer in `app/mastra/index.ts`; use the `dev`/`build` package scripts, never raw `mastra dev`/`mastra build`. Never send a report to Mastra's feedback endpoint (the skill's `references/feedback.md`) without the user's explicit OK for that report.
- Research current docs before non-trivial work with **Drizzle** ([llms.txt](https://orm.drizzle.team/llms.txt)), **Tailwind v4** (context7 via `ctx7` — CSS-first, differs from training data), or **Recharts** (context7 `/recharts/recharts`).

## Security & privacy invariants

The highest-cost rules to break. They always apply, regardless of subsystem; the linked doc has the full mechanics.

- Teacher-only server actions / route handlers: **`requireEffectiveTeacher()`** (or `requireTeacherUserId()` in the file/CRUD actions) — **never** `session.user.isTeacher` or `requireTeacher()`, which ignore "view as student" mode.
- The session user id is **`novedu_user.id`** — migration-seeded user rows carry the Entra `oid` as their id; the `oid` itself lives in `novedu_account.account_id`. A demo build's `credential` accounts carry `account_id` = the user id (`demo-teacher-1`, …), as better-auth's email sign-in requires.
- The **demo login** (one-click sign-in as four seeded personas with a public password) exists ONLY in demo builds: `NOVEDU_AUTH_MODE=demo`, frozen at build time through `next.config.ts`'s `env` (every branch site is the literal `process.env.NOVEDU_AUTH_MODE === "demo"`, demo modules load only by `await import()` inside it — grep-guarded), and CI proves the Entra build's compiled output free of it (`scripts/ci/check-demo-markers.mjs`). A demo build serves only an allowlist of `/api/auth` paths, refuses any Entra setting or a `novedu.at` `AUTH_URL`, and each build refuses a database holding the other mode's accounts (`docs/auth.md`, "Demo mode").
- Student access to any activity = **`checkCode()`** on the stored `novedu_codes` row + the **stateless-HMAC `x-thread-token`** over `(code, userId, threadId)`, both re-verified on **every** server touch (the `/[code]` dispatcher, the CopilotKit route, both public coding routes, the student server actions — mostly through `lib/activity-gate.ts`). No signed links (`docs/codes.md`).
- **`lib/quiz-verify.ts` and `lib/activity-gate.ts` must never gain `"use server"`** — it would mint endpoints leaking the quiz `evaluation` prompts and any code row (guard-tested).
- `novedu_user_chats` is the only user↔chat link, written only for non-anonymous activities. The four sanctioned exceptions — `novedu_reports`, `novedu_coding_keys`, `novedu_quiz_results`, `novedu_moodle_targets`/`novedu_moodle_links` — each sit behind an explicit on-page notice; the last two have no teacher reader (`docs/codes.md`). The activity YAML's `anonymous` default is module-specific: tutor/quiz `true`, **writing `false`**, coding always anonymous, frozen on the code at create time.
- The quiz grader **`quizEvaluator`**, the eval judge **`evalJudge`** and the eval tutor **`evalTutor`** are **never web-reachable by students** (the runtime route 404s every agent id but the code module's own, its per-request runtime registers only that one agent, and the auth-only `GET /api/copilotkit/info` lists only the modules' student-facing agents). Besides `submitAnswer`, their only callers are the teacher-only `POST /api/eval/grade` / `POST /api/eval/judge` / `POST /api/eval/respond`, which supply their system prompts client-side — the server-only quiz `evaluation` prompts never leave the server (`docs/codes.md`, `docs/cli-eval.md`).
- Besides better-auth's own `/api/auth/*` endpoints and the unauthenticated build-identity probe `GET /api/version` (build version, SHA, time, CLI version — nothing else), exactly **two public, non-Entra surfaces**: the coding routes `POST /api/coding/v1/chat/completions` + `GET /api/coding/v1/models`, authenticated by a per-user API key from `novedu_coding_keys` under one identical gate (key row + code row re-verified every request — `docs/coding.md`); and the **Moodle LTI routes** `GET /api/lti/jwks`, `GET`/`POST /api/lti/login`, `POST /api/lti/launch`, `POST /api/lti/pick` plus the picker page `/lti/pick`, which verify signed messages, never read or create a Novedu session, and answer `404` (all but the key set) unless the four `MOODLE_LTI_*` variables are set. Moodle never signs anyone in; the account link happens only on the student's explicit confirmation (`docs/moodle.md`).
- **Uploaded YAML is teacher-only.** `GET /api/files/<name>` is a teacher-bearer route, gated before any lookup; the server's own loaders read app-hosted YAML straight from the database through `appHostedFetcher`, never by a loopback fetch (`docs/files.md`).
- All other CLI/API routes are **session-token bearer**: proxy-excluded per-path and gated **only** by `requireBearerUser`/`requireBearerTeacher` (`lib/api-auth.ts`) — the session resolved on every request, the role is the server-owned `novedu_user.is_teacher`, **no student mode on this channel**; auth never enters the `lib/*-service.ts` pipelines. Adding one = the gate + its own path-bounded `proxy.ts` exclusion + a `docs/api.md` entry (`docs/api.md` lists every route).
- **LLM connectivity is server-only** behind `lib/llm/` — the provider branch exists ONLY in `resolveLanguageModel`, `resolveChatEndpoint`, and `providerUnavailableReason`; endpoints, keys, and Entra tokens never reach the browser. Foundry auth is Entra only — the managed identity / `az` login, or a Foundry-only service principal (`AZURE_FOUNDRY_*`; anything partial or ambiguous fails loudly); never `DefaultAzureCredential`, never the generic `AZURE_*` sign-in variables, never an API key, and its secret never reaches logs, telemetry or `/health`. A code's **LLM override pair** is both-or-nothing via `effectiveLlm` (`docs/ai-models.md`).
- A thinking model's **reasoning is teacher-only and live-only**: the `/api/copilotkit` route picks `ReasoningStrippingRunner` unless `effectiveTeacherForSession()` proves an effective teacher (**fails closed**; view-as-student gets a student's stream), and every agent with `memory:` carries `reasoningStrippingProcessor` in its `outputProcessors`, so `mastra_messages` never stores reasoning — a new memory-backed agent needs it too (`docs/chat.md`).
- Image bytes are served ONLY by the cookie-session `GET /api/image-content/<id>`, which re-checks the active row on every request (incl. a `304`), sends `nosniff` + a sandboxing `Content-Security-Policy`, and applies NO further authorization beyond a live session. SVG renders only via `<img src>`, never inline markup (`docs/images.md`).
- Student-authored Markdown is untrusted: always the sanitized `MarkdownRenderer`, never `rehype-raw` (`docs/writing.md`).
- Telemetry carries **no** message / prompt / PII content on either backend, chosen ONCE at boot by `lib/telemetry-mode.ts` behind the single facade `lib/telemetry.ts`. `cli/src/**` never imports the facade or any OTel SDK (grep-guarded) (`docs/telemetry.md`).
- Usage metering writes two **independent** hourly buckets — `usage_by_code` (no user) and `usage_by_user` (no code). **Never** a `(user × code)` row; ids + counts only (`docs/usage-metering.md`).
- A student's progress (XP, streak, badges, saved quiz results) is served ONLY to that student; teacher views return counts and dates for their own codes only — never a student id or name (`docs/home.md`).
- Fork-PR CI stays **secret-free**; never add `pull_request_target`; deploys are OIDC-only (`docs/ci-security.md`).
- Production Postgres is always passwordless Entra / Managed Identity; password auth is dev/test only. Never point a local boot at `novedu_prod` (`docs/database.md`).

## Rules that apply outside their area

- **Dependency bumps.** Before any `@copilotkit/*`, `@ag-ui/*` or `@mastra/*` bump: wrap any new `AgentRunner` method in all three runner decorators (a guard test reads the list) and run `npm run test:e2e:live-llm` locally (`docs/chat.md`). The OTel packages move in lockstep, including the exact `@opentelemetry/api-logs` pin (`docs/telemetry.md`). `@ai-sdk/openai-compatible` stays exact-pinned on the `2.x` line, and the provider names `scch`/`azure-foundry`/`openrouter` are the metering contract (`docs/ai-models.md`).
- **CLI-bundled `lib/**`** (validators, schemas, prompt builders, `lib/tutor-tools/`, `lib/board/`) imports **nothing** from `app/**`, the DB, or `lib/llm/model.ts`, and carries no `"use server"` (grep-guarded over the whole closure). Changing it warrants a CLI release even with no `cli/` diff (`docs/cli-prompts.md`, `docs/cli-publish.md`).
- **Database.** Every consumer takes the ONE pool from `getPool()` (`lib/db/pool.ts`); app tables use the `novedu_` prefix in `public`, Mastra's live in schema `mastra`, with **no foreign keys** between them (`docs/database.md`).
- **UI.** App CSS stays inside the declared `@layer`s — an unlayered rule silently breaks CopilotKit's utilities. Colours are tokens first; a stock palette class gets a `dark:` partner, and only `lib/theme.ts` sets `<html class="dark">`. A recipe used twice becomes a cva primitive in `components/ui/`; no `@apply`. Keyboard shortcuts go only through `lib/keyboard-shortcuts.ts`. Lists filter in the database via URL search params, never in memory, and delete is bulk-only (`docs/styling.md`, `docs/filtered-lists.md`).
- **Tests.** Prefer fast, secret-free tests; `@live` only when the real DB/LLM/storage is genuinely needed, always with exactly one of `@live-db`/`@live-llm`/`@live-storage`/`@live-telemetry`. Mock the I/O seams but keep security-critical pure modules (e.g. `lib/thread-token.ts`, `lib/moodle-receipt.ts`) real. `tests/unit/docs-references.test.ts` checks every path and `/api/…` route the docs name — fix the doc, never loosen the test (`docs/testing.md`).
- **Azure.** Reach the environment ONLY through its own profile: `AZURE_CONFIG_DIR=~/.htl-azure-novedu az …`, subscription `Novedu`. Device-code login is blocked there (use the tunnelled browser flow); tokens and secret values never pass through a Claude session. Dev holds real student data — treat it like production. One replica per stage is a HARD limit. Coordinate every change with the developer leading the environment (`docs/azure-runtime-env.md`, "Access").

## Where to read

The docs are not auto-loaded: read the area's doc BEFORE working on these paths.

- **Auth, teacher roles, student mode, demo build** → `docs/auth.md`: `auth.ts`, `lib/auth-*.ts`, `lib/demo-*.ts`, `lib/session.ts`, `lib/db/auth-schema.ts`, `proxy.ts`, `app/sign-in/**`, `app/device/**`, `NOVEDU_AUTH_MODE`, `compose.yaml`.
- **CLI / API bearer routes** → `docs/api.md`: `lib/api-auth.ts`, bearer handlers under `app/api/**`, `cli/src/auth.ts`, `cli/src/api.ts`, `cli/src/commands/**`, any new bearer endpoint.
- **Activity registry, `codes sync`** → `docs/registry.md`: `lib/registry-schema.ts`, `cli/src/registry.ts`, `cli/src/sync.ts`.
- **Codes, modules, quiz** → `docs/codes.md`: `app/[code]/**`, `app/codes/**`, `app/api/copilotkit/**`, `lib/activity-gate.ts`, `lib/code-*.ts`, `lib/code-modules/**`, `lib/file-validators.ts`, `lib/quiz-*.ts`, `lib/thread-token.ts`.
- **Moodle hand-in** → `docs/moodle.md`: `lib/moodle-*.ts`, `app/lti/**`, `app/api/lti/**`, `app/[code]/_quiz/hand-in.tsx`; check against a real Moodle with the `novedu-moodle-test` skill.
- **Reports** → `docs/reports.md`: `lib/report-*.ts`, `components/report-button.tsx`, `app/reports/**`, `app/api/reports/**`, `cli/src/commands/reports.ts`.
- **Prompt fragments** → `docs/prompt-fragments.md`: `lib/prompt-fragments/**`, `lib/tutors/**`, `lib/{quiz,writing,coding}-fetch.ts`.
- **Tutor tools** → `docs/tutor-tools.md`: `lib/tutor-tools/**`, `app/mastra/tutor-tools.ts`, the tutor schema's `tools:` field.
- **Tutor board** → `docs/tutor-board.md`: `lib/board/**`, `app/_tutor/board/**`, `lib/tutor-board-store.ts`.
- **Writing** → `docs/writing.md`: `lib/writing-*.ts`, `app/[code]/_writing/**`, `app/codes/[code]/s/**`, `app/mastra/writing-agents.ts`.
- **Coding** → `docs/coding.md`: `app/api/coding/**`, `app/[code]/_coding/**`, `lib/coding-*.ts`, `lib/llm/endpoint.ts`.
- **AI models, LLM providers** → `docs/ai-models.md`: `lib/llm/**`, `lib/llm-context.ts`, `app/mastra/scch.ts`, `app/mastra/model-entry.ts`, `app/mastra/agent-context.ts`, any `llm:` block.
- **Chat (CopilotKit), student photos, reasoning** → `docs/chat.md`: `app/module-chat.tsx`, the per-module chat components, `conversation-view.tsx`, `lib/runtime-headers.ts`, `app/api/copilotkit/reasoning-runner.ts`, `app/api/copilotkit/run-error-runner.ts`, `app/mastra/reasoning-processor.ts`, `lib/image-normalize.ts`, `app/image-check/**`.
- **App-hosted YAML** → `docs/files.md`: `app/files/**`, `app/api/files/**`, `lib/file-store.ts`, `lib/file-service.ts`.
- **App-hosted images** → `docs/images.md`: `app/images/**`, `app/api/images/**`, `app/api/image-content/**`, `lib/image-*.ts`, `components/content-image.tsx`.
- **Styling, theme, shortcuts** → `docs/styling.md`: `app/globals.css`, `components/ui/**`, `lib/utils.ts`, `lib/keyboard-shortcuts.ts`, `lib/theme*.ts`, `app/layout.tsx`, `components/app-chrome.tsx`.
- **Filtered lists** → `docs/filtered-lists.md`: `components/data-list.tsx`, `components/list-*.tsx`, `components/list/**`, `app/codes/_list/**`, `lib/list-engine*.ts`, `lib/db/text-filter.ts`.
- **Postgres, Drizzle, credentials** → `docs/database.md`: `lib/db/`, migrations, `instrumentation.ts`, `scripts/db/*`, Mastra storage in `app/mastra/index.ts`.
- **Telemetry** → `docs/telemetry.md`: `instrumentation.ts`, `lib/telemetry*.ts`, `compose.telemetry.yaml`, the OTel / Azure Monitor dependencies, `recordError`/`emitEvent` call sites.
- **Usage metering** → `docs/usage-metering.md`: `lib/usage-store.ts`, `app/mastra/usage-exporter.ts`, `lib/usage-context-keys.ts`.
- **Usage dashboard** → `docs/dashboard.md`: `app/usage/**`, `lib/usage-stats-store.ts`, `lib/usage-range.ts`, `lib/usage-cost*.ts`, `components/charts/**`.
- **Start page, achievements, saved quiz results, Settings** → `docs/home.md`: `app/page.tsx`, `app/_home/**`, `app/settings/**`, `lib/achievements/**`, `lib/home-data.ts`, `lib/*-facts-store.ts`, `lib/achievement-*.ts`, `lib/quiz-result-store.ts`, `lib/user-settings-*.ts`.
- **LLM diagnostics** → `docs/diagnostics.md`: `app/diagnostics/**`, `lib/diagnostics-*.ts`, `lib/azure-credential.ts`.
- **Azure runtime environment** → `docs/azure-runtime-env.md`: any `az` command, `scripts/db/provision-stage.*`, `.github/actions/deploy-stage/**`, `.github/workflows/promote.yml`, the deploy jobs.
- **CI security** → `docs/ci-security.md`: `.github/workflows/`, any secret or real infrastructure in CI.
- **Testing** → `docs/testing.md`: before adding a test or tagging one `@live`; `fake-llm/**`, `scripts/ci/compose-smoke.mjs`.
- **CLI prompt dumps** → `docs/cli-prompts.md`: `lib/prompt-dump.ts`, `lib/activity-load.ts`, `lib/{quiz,writing,coding}-resolve.ts`, the prompt builders, `cli/src/commands/prompts.ts`.
- **CLI evals** → `docs/cli-eval.md`: `lib/eval-*.ts`, `lib/quiz-feedback-judge.ts`, `lib/tutor-judge.ts`, `cli/src/eval-run.ts`, `cli/src/commands/eval.ts`, `app/api/eval/**`, `app/mastra/eval-agents.ts`.
- **CLI publishing** → `docs/cli-publish.md`: `cli/package.json`, `.github/workflows/publish-cli.yml`, cutting a CLI release.
- **Teacher guide (docs.novedu.at)** → `docs/teacher-docs.md` and `docs/teacher-docs-notes.md`: `teacher-docs/**`, the `novedu-teacher-docs` skill.
