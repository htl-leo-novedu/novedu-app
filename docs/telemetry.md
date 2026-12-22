# Telemetry: OpenTelemetry with two backends (Azure Monitor / standard OTLP)

The app's optional observability. Read it before touching `instrumentation.ts`,
`lib/telemetry*.ts`, the `@opentelemetry/*` / `@azure/monitor-opentelemetry`
dependencies, `compose.telemetry.yaml`, or any call site that records an event or an
error.

These must hold; each is explained in its section below:

- No conversation, prompt or PII content reaches telemetry on either backend
  (Privacy invariant).
- The backend is chosen once at boot in a fixed order; exactly one runs per process,
  and a failed start never falls back to the other (Backends, and which one runs).
- The OTLP path passes the `NodeSDK` only instrumentations, the fixed detector set
  and the service name; never `headersToSpanAttributes` or
  `enhancedDatabaseReporting`, no diag logger of our own, no shutdown or flush
  handling (The standard OTLP path; Failure and lifecycle).
- The OTel packages and the Azure distro are bumped together, with `api-logs` pinned
  exactly to the distro's version (Dependencies).
- `cli/src/**` never imports the facade or any OTel SDK (The seam).

## Backends, and which one runs

Server-side traces, metrics, logs and exceptions go to **exactly one** backend per
server process, chosen once at startup by the pure resolver `lib/telemetry-mode.ts`:

| Condition (checked in this order)                 | Result                                             |
| ------------------------------------------------- | -------------------------------------------------- |
| `OTEL_SDK_DISABLED=true`                          | Telemetry disabled, regardless of other settings.  |
| Non-empty `OTEL_EXPORTER_OTLP_ENDPOINT`           | **Standard OTLP** path (`@opentelemetry/sdk-node`); no Azure initialization. |
| Non-empty `APPLICATIONINSIGHTS_CONNECTION_STRING` | **Azure Monitor** path (`@azure/monitor-opentelemetry`). |
| Neither destination configured                    | Telemetry disabled; no SDK, no exporter, no network sink. |

**OTLP wins when both are set**, so a local `.env` can point at Aspire without
removing the Azure setting, and an Aspire AppHost (which injects
`OTEL_EXPORTER_OTLP_ENDPOINT`) needs no Novedu-specific configuration. The flip side:
**setting `OTEL_EXPORTER_OTLP_ENDPOINT` on a stage switches it off App Insights.**
Only that variable opts into the standard path; the per-signal variables
(`OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` etc.) alone do not.

The two paths are mutually exclusive by construction: the Azure distro replaces any
global provider it finds, which is why the resolver picks one and only one. Bring-up
is cached including its failure: a backend that fails to start leaves telemetry off
until restart and never falls back to the other one. Environment changes take effect
after a restart.

The App Insights connection string is a **secret**: it lives in the gitignored local
`.env` and in the stage's app settings, **never in the repo or CI**, so `qa.yml` stays
secret-free (`docs/ci-security.md`). CI runs with telemetry off. An OTLP endpoint is
not a secret, but is never committed either.

## The seam: `lib/telemetry.ts`

All telemetry goes through one facade, so the rest of the app never imports an SDK
and never selects a backend: `initTelemetry()` (called once from
`instrumentation.ts`), `recordError()` and `emitEvent()`. The facade dynamically
imports the chosen initializer (`lib/telemetry-azure.ts` or `lib/telemetry-otlp.ts`),
so neither SDK enters edge or browser bundles. `recordError()` and `emitEvent()` are
no-ops without a registered provider, so shared code may import the facade freely.
The file's header and docstrings explain each function.

The **CLI never initializes telemetry** and must not create an exporter even with
`OTEL_*` or Azure variables in its environment: `cli/src/**` imports neither the
facade nor any `@opentelemetry/sdk-*`, instrumentation or exporter package nor the
Azure distro, walked transitively and grep-guarded by
`lib/telemetry-isolation.unit.test.ts`. The facade sits outside the CLI's bundled
closure, so changing it implies no CLI release.

## The standard OTLP path

`lib/telemetry-otlp.ts` passes the `NodeSDK` only `instrumentations`,
`resourceDetectors` and, when `OTEL_SERVICE_NAME` is blank, `serviceName`
(`novedu-chat`). Passing an exporter, processor or reader would bypass the SDK's
environment-based setup for that signal, so protocol, headers, per-signal exporters,
sampler and intervals are the SDK's standard `OTEL_*` variables, not ours (see the
[OpenTelemetry SDK configuration](https://opentelemetry.io/docs/languages/sdk-configuration/)).

The resource detectors are the fixed set `env, host, os, serviceinstance`. Never the
`process` detector (in NodeSDK's default set and in
`OTEL_NODE_RESOURCE_DETECTORS=all`): it exports `process.command_args` (the full argv)
and `process.owner` (the OS username). The explicit list also makes
`OTEL_NODE_RESOURCE_DETECTORS` ignored.

Novedu installs **no diagnostic logger of its own**. `OTEL_LOG_LEVEL` turns on the
SDK's console diagnostics, which can echo the configured endpoint, so leave it unset
in production. A malformed `OTEL_EXPORTER_OTLP_ENDPOINT` does not make `start()`
throw: the SDK warns (visible only with `OTEL_LOG_LEVEL`) and drops the URL, so
nothing reaches the intended receiver.

## The Azure Monitor path

`lib/telemetry-azure.ts` calls `useAzureMonitor()` with only the connection string.
The distro builds its own `NodeSDK` with the same bare HTTP and `pg` instrumentations
plus Azure resource detection, the App Insights sampler and custom-event mapping, and
keeps Live Metrics on. `OTEL_SERVICE_NAME` becomes the `cloud_RoleName`. The distro
installs its own console diagnostic logger (warnings and above).

## Dependencies

`@opentelemetry/sdk-node` and the three instrumentations (`http`, `pg`,
`runtime-node`) are direct dependencies at the ranges the installed distro resolves
to; `@opentelemetry/api` and `@opentelemetry/api-logs` are **exact pins of the
versions the distro itself pulls**. The API packages hand out the global tracer and
logger, so our imports and the distro's must share one installed copy: pinning
`api-logs` to a version the distro does not use installs a second copy, and the
global logger ends up split across two. `npm ls @opentelemetry/api-logs` shows one
hoisted copy with every consumer deduped onto it, except an older copy nested under
`@azure/opentelemetry-instrumentation-azure-sdk`, which is transitive inside the
distro and not ours to align.

These are lockstep 0.x releases: **bump `sdk-node`, the instrumentations and
`api-logs` together with the distro**, and re-pin `api-logs` to the version the new
distro resolves to. The distro, `sdk-node` and the three instrumentations patch
modules at `require` time, so they are listed in `serverExternalPackages`
(`next.config.ts`) beside `pg`.

## Startup (`instrumentation.ts`)

`register()` runs once per server instance, Node runtime only; its header lists the
full startup order. Telemetry comes right after the sign-in-mode check and **before
anything opens a connection**, so the auto-instrumentation can patch the HTTP and
`pg` modules. Startup never waits for a receiver. Telemetry is independent of the
database: it is gated on its own destination settings, so the no-`DATABASE_URL` boot
still initializes it.

## Capturing uncaught errors: `onRequestError`

`instrumentation.ts` also exports Next's **`onRequestError`** hook, fired for every
uncaught error in route handlers, server actions and RSC renders. It calls
`recordError(err, { path, routeType })`, never headers. This is the capture path for
errors auto-instrumentation misses, notably async DB-driver rejections.
`recordError()` records on a **root** span because an errored request's own span is
dropped by sampling; its comment in `lib/telemetry.ts` explains why.

Errors that are caught and swallowed never reach the hook. A store's database
failure goes through `reportStoreFailure` (`lib/store-failure.ts`), which calls
`recordError()` with a fixed message and the SQLSTATE (`docs/database.md`, "Store
failures"); any other site that swallows an error calls `recordError()` itself if it
should be exported.

## What the signals look like

Both backends run the HTTP and `pg` instrumentations; the OTLP path adds
`instrumentation-runtime-node`.

- **Requests** are nested SERVER spans: `instrumentation-http`'s span wraps Next's own
  (three for a page, two for an API route). Azure maps every SERVER span to its own
  `AppRequests` row (see Operating the Azure path). Incoming instrumentation stays
  on because it provides the unsampled request-duration metric.
- **Outgoing `fetch`** (LLM calls) is undici, which `instrumentation-http` does not
  cover; Next's own `fetch <METHOD> <url>` CLIENT span covers it
  (`NEXT_OTEL_FETCH_DISABLED=1` would hide it).
  `instrumentation-undici` is not installed; add it only if a real LLM call shows no
  span.
- **Postgres**: on Azure a failed statement is an `AppDependencies` row with
  `success == false` plus an `AppExceptions` row naming the SQLSTATE
  (`code: 42501` for a privilege problem). That is the first place to look when a
  boot logs one (`docs/database.md`, the ownership hazard).

Full prompt or agent tracing and capture of console output are out of scope.

## Privacy invariant: no message, prompt or PII content

**Telemetry never carries conversation, prompt or PII content**, on either backend.
What holds this:

- HTTP instrumentation captures **no bodies and no headers**; never opt into
  `headersToSpanAttributes`.
- `instrumentation-pg`'s `enhancedDatabaseReporting` stays `false`, so bound parameter
  values are never captured. The SQL text is exported as-is: every database client
  (Drizzle, Mastra's store, better-auth's adapter) sends parameterized SQL, so it
  carries `$1`-style placeholders, not data. `lib/telemetry-pg-canary.unit.test.ts`
  asserts that a bound string exports no literal.
- The OTLP resource never carries `process.command_args` / `process.owner` (the
  fixed detector set).
- **`emitEvent()` and `recordError()` are the one seam where content could leak**:
  pass them only identifiers, names, counts and booleans. `recordError()` keeps the
  message of a plain `Error` only (ours or a dependency's), so keep the messages you
  throw static or identifier-only; every other error's message is withheld (see its
  docstring).
- **Container output counts too**: Azure keeps it in Log Analytics. A provider error
  carries the whole request (`requestBodyValues`), a database error the statement's
  parameters, so neither is ever handed to a console as it is. Mastra logs through
  `createMastraLogger` (`app/mastra/logger.ts`), which keeps fixed messages,
  identifiers and described errors only; our own code logs such an error as
  `describeError(error)` (`lib/content-free-error.ts`) or, in a store, through
  `reportStoreFailure`.

Known gap: a tutor code, an access credential, appears in the request URL attribute
(`AppRequests.Url` on Azure, `url.full` elsewhere). No change may broaden the captured
content.

## Failure and lifecycle

Telemetry is **best effort**. An unavailable receiver, export timeout, queue overflow
or SDK start failure never prevents startup, migrations or request handling, and a
receiver that comes back is picked up by later exports with no app action.

There is **no shutdown or flush handling** on either path: Next's standalone server
owns signal handling, and a competing listener would race it. Do not use
`NEXT_MANUAL_SIG_HANDLE`, private Next lifecycle APIs or a custom server for
telemetry.

## Aspire local setup

The standalone [Aspire dashboard](https://aspire.dev/dashboard/standalone/) is the
reference OTLP receiver for local development and short diagnostic sessions outside
Azure. It runs from `compose.telemetry.yaml`, whose header has the commands; start the
app with `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318`. Any other OTLP receiver
works through configuration alone; hosting elsewhere (Prometheus, Grafana, a vendor)
means pointing the same variables at an OpenTelemetry Collector.

- Keep the defaults: browser-token login for the UI and an unsecured OTLP receiver
  for trusted local senders, both ports on loopback only. **Never set
  `ASPIRE_DASHBOARD_UNSECURED_ALLOW_ANONYMOUS`**: it disables all dashboard
  authentication.
- Only OTLP/HTTP is published (`http/protobuf`, the SDK default); there is no gRPC
  port.
- The dashboard keeps telemetry in memory and loses it on restart. Durable storage
  and production hosting of a non-Azure backend are out of scope.

## Operating the Azure path

- **Querying:** each stage has its own workspace-based App Insights component
  (`appi-novedu-dev` / `appi-novedu-prod`) on the shared `log-novedu` workspace,
  reached with the Novedu `az` profile (`docs/azure-runtime-env.md`, "Access"). Use
  the `App*` table names (`AppRequests`, `AppDependencies`, `AppExceptions`,
  `AppEvents`, …) and filter by the stage's `_ResourceId`.
- **Sampling:** `AppRequests` is sampled and holds one row per SERVER span, so a
  request appears as two or three nested rows and counting rows misleads. The
  `http.server.request.duration` metric in `AppMetrics` is unsampled: use it for
  request counts and durations.
- **The read side in the app:** the teacher-only `/diagnostics` page
  (`docs/diagnostics.md`) queries this resource through the `ApplicationId` in the
  connection string; the app's identity needs **Reader** on its own stage's
  `appi-novedu-<stage>`.

## Tests

The telemetry tests (`lib/telemetry*.unit.test.ts`) are secret-free and hermetic: no
Aspire, no Azure, no network beyond loopback. Each case that starts the real `NodeSDK`
lives in its own file on purpose: the SDK registers global providers that cannot be
replaced within a worker, and Vitest's per-file isolation keeps them from leaking.

**Manual acceptance check** (never part of any suite; run once per change to the
telemetry code):

1. `docker compose -f compose.telemetry.yaml up -d`; open the dashboard login URL from
   `docker compose -f compose.telemetry.yaml logs aspire`.
2. `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:4318 npm run dev`; the app log shows
   `telemetry: mode=otlp`.
3. Sign in at `http://localhost:3000` as a teacher; upload a self-contained tutor YAML
   at `/files/new`, mint a code for it at `/codes/new`, open `/<code>`, send one
   message, get a reply.
4. In the dashboard: resource `novedu-chat` is listed; Structured Logs shows
   `app_started`; Traces shows the chat turn as ONE trace with nested SERVER spans
   (never sibling request spans), `pg.query:*` spans whose `db.query.text` carries `$1`
   placeholders and no bound values, and a `fetch POST <LLM endpoint>` client span; the
   resource has no `process.command_args` / `process.owner`; HTTP spans carry no header
   attributes; Metrics shows `nodejs.eventloop.*`, `v8js.memory.*` and
   `http.server.request.duration`.
5. `docker compose -f compose.telemetry.yaml stop`; the app still answers
   `/api/version` and a chat turn.
6. `docker compose -f compose.telemetry.yaml start`; a further request shows up in the
   dashboard after the next export.
7. `docker compose -f compose.telemetry.yaml down`.

No real student content is used at any step.
