# LLM diagnostics

The teacher-only page `/diagnostics` (the `/diagnostics` entry in
`components/nav-menu.tsx`) reads the app's own Application Insights telemetry for a
time span. It shows how the upstream LLM calls behaved and what students
experienced. Its **Copy report** button puts a plain-text summary on the clipboard
for a support case.

Read before touching: `app/diagnostics/**`, `lib/diagnostics-*.ts`, and
`buildMonitorCredential` in `lib/azure-credential.ts`.

These must hold; each is explained in its section below:

- The page is read-only over telemetry the app already emits: no telemetry change,
  no new setting, no API route (Scope).
- App Insights is read with an Entra token from `buildMonitorCredential()`, never
  `DefaultAzureCredential` and never an API key (Reading App Insights).
- The page gate is the whole gate, and no host, endpoint URL or connection string
  reaches the browser or the report (Security & privacy).

## Scope

The page only reads what `docs/telemetry.md` already sends. It adds no telemetry, no
setting and no API route; like `/usage` it is a server-rendered page. The resource
is addressed by the `ApplicationId` inside the existing
`APPLICATIONINSIGHTS_CONNECTION_STRING`. Without one the page shows a "Not
configured" card and never calls Azure.

## Reading App Insights

`lib/diagnostics-client.ts` is the one read seam. It calls the App Insights query
API with a token from `buildMonitorCredential()`: an explicit
`ChainedTokenCredential(AzureCliCredential, ManagedIdentityCredential)` in the
ambient tenant. `DefaultAzureCredential` is ruled out for the same reason as
everywhere else in the app: it would pick up the `AZURE_*` variables that belong to
user sign-in and authenticate as the wrong principal (`lib/azure-credential.ts`).

The client never throws. Each query resolves to its table or a typed failure, so a
slow or failing query degrades only its own sections. It never logs the connection
string, the request URL (it carries the app id), a header or the token.

The queries go to the App Insights **resource** endpoint, so they use the classic
table names (`dependencies`, `requests`, `itemCount`, `customDimensions`). A
hand-written query in Log Analytics uses the workspace `App*` names instead
(`docs/telemetry.md`, "Operating the Azure path").

## Time model — local in the UI, UTC in the report

The UI thinks in the **viewer's** time zone, unlike `/usage`, which counts in UTC and
only labels its hours in the viewer's zone (`docs/dashboard.md`, "Time model"). The
server cannot know the zone, so the URL of a preset carries it as `tz`; without one the
page renders `EnsureRange`, which adds the browser's zone, and nothing is queried before
that. Presets are resolved on the
server against an injected `now`, so reloading "Today" always shows fresh data. A
custom range arrives as two ISO UTC instants the browser already converted.

Bins are aligned to the range start in the KQL (`bin_at`) and in `binStarts`, so
every chart zero-fills key for key. Presets, fallbacks, bin sizes and the DST
handling are in `lib/diagnostics-range.ts`.

Charts and tables render local time. The clipboard report uses ISO UTC everywhere
and names the local zone once, on its Range line.

## What the data can and cannot say

- **Sampled.** Every count is an estimate (`sum(itemCount)`) and every percentile is
  weighted; the page and the report show the sampling note. Telemetry also arrives a
  few minutes late. Request rows are sampled and nested two or three spans deep, so
  for exact request counts and durations outside this page, use the unsampled
  `http.server.request.duration` metric (`docs/telemetry.md`).
- The LLM "wait" is the time until the response **headers** arrive, not the full
  stream.
- LLM call rows carry no model, module or code. Only the host identifies the
  provider. `lib/diagnostics-hosts.ts` maps hosts to provider names through
  `resolveChatEndpoint`, so a provider not configured on this server shows its
  historical calls as "other".
- Student impact counts the failed turns `RunErrorReportingRunner` records
  (`docs/chat-copilotkit.md`). They meet the LLM calls by time only, and a send that dies in the
  browser never reaches the server, so it is missing here.
- Youth protection counts the checks that failed or were skipped, the `recordError`
  rows of area `youth-protection` (`docs/youth-protection.md`); each let a student
  message through unchecked. The page shows them only when there are any.
- Outside the Azure telemetry mode (OTLP wins when both are set, usually locally),
  this process's own recent calls never reach App Insights; the page shows a banner.
- Further facts the queries rely on (a 503 recorded as a success, bare-host targets,
  nested request rows) are listed in the header of `lib/diagnostics-kql.ts`.

## Security & privacy

- Teacher-only via `requireTeacherPage()`; a teacher in student mode is denied. The
  page gate is the whole gate: there is no route, no `proxy.ts` change and no new
  public surface.
- The connection string stays on the server; only the `ApplicationId` is extracted.
- No user input reaches a query: the only values are two validated `Date`s and the
  `BinSize` enum, and no host literal is interpolated.
- Only provider **names** reach the browser and the report. Hosts are mapped away on
  the server, so no endpoint URL leaves it (the LLM-connectivity invariant,
  `docs/ai-models.md`). "Server" in the report is the app's own public host.
- The queries read only content-free telemetry (`docs/telemetry.md`) and show no
  user ids, codes or content.
- Each stage's `ApplicationId` addresses that stage's own App Insights resource,
  never another stage's or the shared workspace.

## Operations

The app's identity needs **Reader on its own App Insights resource**: each stage's
`ca-novedu-<stage>` on its `appi-novedu-<stage>` (`docs/azure-runtime-env.md`). A
fresh assignment answers 403 for a few minutes. The stage's
`APPLICATIONINSIGHTS_CONNECTION_STRING` must contain `ApplicationId=`, or the page
shows "Not configured".

Locally the `az login` identity reads the resource named by `.env`. For a resource in
the Novedu tenant, sign in under `AZURE_CONFIG_DIR=~/.htl-azure-novedu`
(`docs/azure-runtime-env.md`, "Access") and start the app with the same variable.

After an assignment, open `/diagnostics` once on that stage. The live e2e runs with
the developer's identity and cannot prove the deployed one.

## Testing

All tests but one are hermetic: unit tests mock the fetch and the credential, and
`lib/diagnostics-report.fixture.ts` (a real incident) pins the report format. The
hermetic `e2e/diagnostics.spec.ts` sees the not-configured card in CI but settled
sections on a machine whose `.env` holds a connection string.

`e2e/diagnostics.live.spec.ts` (`@live @live-telemetry`, `npm run
test:e2e:telemetry`) proves the real endpoint accepts all six queries. It is local
only, needs `.env` and `az login`, and skips without the connection string
(`docs/testing.md`).

## Extending

- A new signal = a builder in `lib/diagnostics-kql.ts` (typed values only), a shaper
  in `lib/diagnostics-shape.ts` (read columns by name, return a `SectionState`), a
  promise in `app/diagnostics/load.ts`, a section behind its own Suspense boundary,
  and, if it belongs in a support case, a block in `lib/diagnostics-report.ts` plus
  the golden test.
- Charts and cards come from the usage dashboard's shared pieces
  (`components/charts/**`, `components/dashboard-ui.tsx`,
  `components/dashboard-skeletons.tsx`; `docs/dashboard.md`, "Charts & palette").
- A new provider needs nothing here: its host comes from `resolveChatEndpoint`.
