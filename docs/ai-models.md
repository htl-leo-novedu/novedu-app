# AI models & LLM providers

How the app talks to language models: three OpenAI-compatible providers behind one
isolated seam. Every activity YAML picks `llm.model`, `llm.provider` (default
`"OpenRouter"`) and an optional `llm.reasoning` level. Those values are the **default**: a
code may carry an override (`novedu_codes.llm_provider` / `llm_model` /
`llm_reasoning`) whose provider and model are both-or-nothing. It replaces the whole
`llm:` block **wholesale**, so an override without a level also drops the YAML's
level. `effectiveLlm` (`lib/code-store.ts`) applies that precedence at every
consumption site (`docs/codes.md`), and the availability gate runs on the
**effective** provider.

These must hold; each is explained in its section below:

- The provider branch exists only in three functions (The `lib/llm/` seam).
- Endpoints, keys and tokens never reach the browser (Server-only invariant).
- Foundry auth is Entra only: no API key, never `DefaultAzureCredential`, never a
  silent fallback (Foundry auth).
- The ai-sdk provider names are the metering contract (Metering contract).
- OpenRouter and SCCH stay on an exact-pinned `@ai-sdk/openai-compatible` 2.x with
  three mandatory flags (Two ai-sdk packages).

Read before touching: `lib/llm/**`, `app/mastra/scch.ts`, `lib/scch-endpoint.ts`,
`buildCognitiveServicesCredential` in `lib/azure-credential.ts`, the `llm:` block
of any activity schema, and the optional-provider probes in `lib/health.ts`.

## The three providers

| | OpenRouter | Azure Foundry | SCCH |
|---|---|---|---|
| What | Hosted multi-vendor router; the stages reach Azure-backed GPT models through its EU endpoint | Azure OpenAI resource, OpenAI-compatible **v1** surface (no `api-version`) | vLLM GPU server of a former hosting partner (Austria-only network) |
| Configured by | `OPENROUTER_API_KEY`; `OPENROUTER_BASE_URL` overrides the endpoint | `AZURE_FOUNDRY_ENDPOINT` | `SCCH_BASE_URL` + `SCCH_API_KEY` |
| Auth | Static bearer key | **Entra** bearer; no API key exists (Foundry auth) | Static bearer key |
| `llm.model` | `<vendor>/<model>` routing key (e.g. `openai/gpt-6-luna`) | Deployment name (e.g. `gpt-6-luna`) | Raw model id (e.g. `RedHatAI/gemma-4-31B-it-FP8-Dynamic`) |

`model` is free text for all three; a wrong name fails at runtime. Only SCCH has
live model discovery (`app/mastra/scch.ts`).

OpenRouter is the default provider. SCCH stays a valid provider name so that older
activities naming it keep working wherever it is configured; nothing new defaults
to it. One exception (`defaultProviderFor`, `lib/llm/provider.ts`): an activity that
names SCCH's `RedHatAI/gemma-4-31B-it-FP8-Dynamic` and no provider runs on SCCH. Many
older activities were written that way, and OpenRouter has no model of that id. The
default therefore depends on the model: fill in a missing provider only through
`defaultProviderFor` / `withDefaultProvider`, never with `DEFAULT_PROVIDER` directly.

All three are **optional**: without a provider's settings the app boots and runs
without it, because everything provider-specific is built lazily on first use
(SCCH's startup model listing just comes back empty). The optionality is enforced
through `providerUnavailableReason` (`lib/llm/availability.ts`): the authoring
gate rejects a file naming an
unconfigured provider with `PROVIDER_UNAVAILABLE`, and the runtime guards catch one
that arrives anyway (externally hosted YAML, an env change), so no chat dies on a
raw "… is not set" error. The CLI never runs this gate; its bundled validation core
stays environment-free.

**OpenRouter on the stages** (`dev.novedu.at`, `app.novedu.at`) is an allowlist,
not the whole catalogue: each stage's key belongs to an OpenRouter workspace whose
guardrail policy accepts only `openai/gpt-6-luna`, `openai/gpt-6.1-sol`, `openai/gpt-6.2-sol` and
`openai/gpt-5.6-luna`, served BYOK-only by an Azure OpenAI resource
(`docs/azure-runtime-env.md`). The app knows nothing of that list — authoring and
the save-time gate accept any OpenRouter id, and a model outside it fails at
runtime with OpenRouter's `404` ("… matching your guardrail restrictions"), like a
wrong model name.

## The `lib/llm/` seam — where the distinction lives

The provider branch exists in exactly **three functions**, and every call site asks
one of them without learning which provider answered:

- `resolveLanguageModel` (`lib/llm/model.ts`): the **agent path**, an ai-sdk chat
  model. It imports `app/mastra/scch.ts` (with its startup model discovery), so only
  agent modules may import it, never the coding route.
- `resolveChatEndpoint` (`lib/llm/endpoint.ts`): the **raw path** (the coding
  proxy), URL + `authHeader()` + the `adaptBody` dialect hook. Side-effect-free; it
  must not import `app/mastra/scch.ts`.
- `providerUnavailableReason` (`lib/llm/availability.ts`): app-only, never bundled
  by the CLI.

`lib/llm/provider.ts` is the single, client-safe definition of the provider
literals, the reasoning levels and the ai-sdk provider names. The `*-endpoint`
modules and the provider-agnostic failure classifier
(`lib/llm/upstream-error.ts`) never branch on the provider themselves.

Adding a provider touches:

- one branch in each of the three functions above;
- `lib/llm/provider.ts`: the literal in `LLM_PROVIDERS` (the schemas, the registry
  schema and the CLI's `--llm-provider` check derive from it), the spelled-out
  comparison in `parseLenientProvider`, an ai-sdk name constant and its
  `providerFromModelProviderId` mapping;
- its `providerOptions` key in `reasoningOptionsKey` (`lib/llm/model.ts`; the type
  forces it);
- the inline mirror of `LlmProvider` in `lib/prompt-fragments/errors.ts`;
- the hand-written provider lists in messages and help texts: `lib/activity-load.ts`,
  `lib/code-store.ts`, `lib/registry-schema.ts`, `cli/src/commands/eval.ts`,
  `cli/src/commands/codes.ts`;
- for an optional provider, a configured check and a `/health` probe
  (`lib/health.ts`), plus its settings in `README.md`;
- optionally, quick picks in `lib/llm/presets.ts`;
- the usage dashboard's cost cards, which are split by provider label
  (`lib/usage-cost.ts`, `lib/usage-stats-store.ts`, `app/usage/cost-section.tsx`;
  `docs/dashboard.md`);
- docs: this file, `docs/registry.md`, the teacher guide, and a CLI release
  (`docs/cli-publish.md`), since the schemas are CLI-bundled.

## Two ai-sdk packages

The agent path builds its three providers from **two** packages, and the split is
load-bearing:

| | OpenRouter | SCCH | Azure Foundry |
|---|---|---|---|
| Package | `@ai-sdk/openai-compatible` (`lib/llm/model.ts`) | `@ai-sdk/openai-compatible` (`app/mastra/scch.ts`) | `@ai-sdk/openai` (`lib/llm/model.ts`) |
| Chat model | `.chatModel(id)` | `.chatModel(id)` | `.chat(id)` (the bare `provider(id)` targets the Responses API) |
| `providerOptions` key | the **instance name**, `"openrouter"` | the **instance name**, `"scch"` | the fixed `"openai"` |
| Reasoning text | `reasoning_content ?? reasoning` → ai-sdk reasoning parts | `reasoning_content` → ai-sdk reasoning parts | dropped (gpt-5.x emits none on Chat Completions anyway) |
| Structured output | opt-in `supportsStructuredOutputs: true` | opt-in `supportsStructuredOutputs: true` | always on |

**Why OpenRouter and SCCH are not on `@ai-sdk/openai`.** OpenRouter's reasoning
models send their thinking as `reasoning`, SCCH's vLLM models as
`reasoning_content`. The `@ai-sdk/openai` chat parser silently drops both;
`@ai-sdk/openai-compatible` maps them onto ai-sdk reasoning parts, which Mastra
streams to the chat, so the thinking takes one path for both (still teacher-only,
`docs/chat.md`).

The two `@ai-sdk/openai-compatible` instances share the same version pin and the
same three flags, for the same reasons, and `stripAssistantReasoning` is one exported implementation
(`app/mastra/scch.ts`), not a copy:

- **Exact version pin.** The `2.x` line is the one built for ai-sdk v6, which this
  app runs. npm's `latest` on that package is `3.x`, for a different SDK
  generation, and must NOT be installed; a caret range is not protection enough.
- **`includeUsage: true`.** Without it a streaming call reports no token usage, so
  metering would silently read zero (`docs/usage-metering.md`).
- **`supportsStructuredOutputs: true`.** The package defaults it to `false` and then
  drops the `json_schema`, sending a bare `json_object`. The quiz grader and the
  eval grade/judge routes would get free-form JSON back: a silent quality
  regression, not a hard error.
- **`transformRequestBody: stripAssistantReasoning`.** The package replays a
  previous turn's `reasoning_content` on outgoing assistant messages. Gemma then
  answers into `reasoning_content` on the turn after a tool call, leaving the
  student a blank reply. The strip is unconditional because `model` is free text,
  so a per-model branch has nothing reliable to key on. Stored history carries no
  reasoning either, through a separate output processor (`docs/chat.md`).

The flags are guarded in `app/mastra/scch.unit.test.ts` and
`app/mastra/scch.wire.unit.test.ts`. The coding proxy uses no ai-sdk at all; it
passes the upstream body through, `reasoning_content` included.

## The reasoning level

`llm.reasoning` is one of `REASONING_LEVELS` (`lib/llm/provider.ts`), sent as the
OpenAI `reasoning_effort` parameter to all three providers. It is also the optional
third member of the code override. The tuple is the **union** of what our models
speak, not a set every model accepts, and nothing narrows it per model: the
upstream call is the only validator, and a rejected level fails like a wrong model
name.

Models react in three ways the app cannot know in advance:

- **A real effort ladder**: thinking grows as the level rises (Qwen 3.8 on SCCH,
  Foundry's gpt-5.x deployments). Qwen's `xhigh` thinks about 2.4 times as much as
  its `low`, and an omitted level equals `xhigh`, its default.
- **A boolean**: only `none` changes anything; every other level gave a
  byte-identical trace (Gemma 4 on SCCH).
- **A hard 400** on a level the model does not know. Qwen 3.8 accepts exactly
  `none`, `low`, `medium` and `xhigh` (vLLM: "Supported types are xhigh (default),
  medium, and low") and rejects `minimal`, `high` and `max`. `minimal` is **deployment-specific** even inside one
  provider (one Foundry deployment rejects it, another accepts it), which is why
  validation cannot move server-side.

`max` stays out of `REASONING_LEVELS`: Qwen rejects it and no house model needs it.

`none` is NOT the same as omitting the field: `none` sends `reasoning_effort:
"none"` and turns a thinking model off, while an absent level sends nothing and
keeps the model's default. SCCH also serves some models as separate ids (e.g.
`Qwen/Qwen3.8-27B-FP8 - Reasoning OFF`); that stays a `model` choice, not a
`reasoning` one.

How the level reaches the wire:

- **Agent path**: every agent's `model:` resolver returns `modelEntry`
  (`app/mastra/model-entry.ts`), the `ModelWithRetries[]` array form with
  `providerOptions: { <key>: { reasoningEffort } }`. The array form is required: a
  bare-model return drops `providerOptions`, and Mastra's `modelSettings.reasoning`
  is a no-op for the `LanguageModelV3` providers of ai-sdk v6 (a limit of the SDK
  generation, not of our providers). The key is per **package** (the table
  above), and a wrong key is silent: the option is never parsed and
  `reasoning_effort` never reaches the wire. `lib/llm/model.unit.test.ts` asserts
  the keys, `app/mastra/model-entry.unit.test.ts` the placement.
- **Raw path**: `buildUpstreamChatBody` (`lib/coding-proxy.ts`) pins the effective
  level like `model`, overwriting a client-sent `reasoning_effort`; with no level
  configured the client's value passes through.

## Reporting an upstream failure

`classifyUpstreamLlmError` (`lib/llm/upstream-error.ts`) turns one failed model
call into a caller-safe `message`, a `terminal` flag and `telemetry` attributes; a
wrapped error (ai-sdk `RetryError`, Mastra's `cause` chain) classifies like a raw
one. The rules:

- **`terminal`** only when the request can never succeed as sent; the caller
  answers `4xx` and no client retries. 429 and 5xx stay retryable. An upstream
  `401`/`403` is a server fault (the server's credentials, or for `403` also a
  spending limit or guardrail on the server's account), so the caller gets a `502`
  and retries stay live.
- **`message`** carries only the provider and model the caller sent, the upstream
  status and the upstream error code. It claims a wrong model name only on a
  proving code (`DeploymentNotFound`, `model_not_found`); a bare `404` is worded to
  also cover a guardrail allowlist and a misconfigured endpoint.
- The provider's free-form message reaches neither the response nor telemetry (it
  is the field most likely to echo request content). The endpoint URL goes only to
  telemetry.

Only the teacher-only eval routes use it (`POST /api/eval/grade`,
`/api/eval/judge`, `/api/eval/respond`; `docs/cli-eval.md`). The **student** paths
deliberately do not: a student can neither fix a deployment nor be shown
infrastructure detail, so `lib/quiz-actions.ts` keeps one generic sentence.

## Foundry auth

There is no Foundry API key anywhere. `foundryBearerToken()`
(`lib/llm/foundry-endpoint.ts`) holds one process-wide token provider that caches
and refreshes the Entra token, so callers await a fresh bearer per request and
never hold one. Token acquisition is bounded by a timeout for every caller (the
coding proxy, the agents' custom `fetch`, the health probe), so a stuck `az` or
IMDS rejects instead of stalling a request.

`buildCognitiveServicesCredential()` (`lib/azure-credential.ts`) picks the
credential from configuration: with none of the `AZURE_FOUNDRY_*` service-principal
variables, the `az login` → Managed Identity chain; with `AZURE_FOUNDRY_TENANT_ID` +
`AZURE_FOUNDRY_CLIENT_ID` + exactly one of `AZURE_FOUNDRY_CLIENT_SECRET` /
`AZURE_FOUNDRY_CLIENT_CERTIFICATE` (PEM content), a service principal that can reach
a Foundry resource in any tenant. Anything partial or ambiguous throws at first
use with a message naming the variables, never their values, and **never** falls
back to the chain.

The settings carry Foundry-specific names on purpose: the generic
`AZURE_TENANT_ID` / `AZURE_CLIENT_ID` / `AZURE_CLIENT_SECRET` belong to user
sign-in (`auth.ts`), which is also why the chain is **never**
`DefaultAzureCredential` (its `EnvironmentCredential` would pick them up). The
secret or certificate is the only Foundry credential material the app accepts:
locally it sits in `.env`, on a stage it comes from that stage's Key Vault (a
certificate as a Key Vault certificate with the PEM content type). It never appears
in logs, telemetry or `/health`.

RBAC: whichever identity is used needs the **`Cognitive Services OpenAI User`**
role (`5e0bd9bd-7b93-4f28-af87-19fc36ad61bd`) on the Foundry resource — the
deployed app's Managed Identity, each developer's own account for local dev, or
the service principal.

## Server-only invariant

Endpoints, the OpenRouter and SCCH keys, the Foundry service principal's secret or
certificate, and Entra tokens live in server modules only and never reach the
browser, for every module including the coding proxy (`docs/coding.md`).
`provider` is part of the activity YAML like `model`: server-read, live, never
client-trusted.

## Metering contract

Every provider instance is **named** (`scch` / `azure-foundry` / `openrouter`, the
constants in `lib/llm/provider.ts`), and both packages turn that into
`attributes.provider = "<name>.chat"` on every Mastra MODEL_GENERATION span. The
usage exporter maps it back with `providerFromModelProviderId`; that is how usage
learns its `provider`/`model` with no per-module wiring
(`docs/usage-metering.md`). **Renaming a provider silently breaks that
attribution.** For the `@ai-sdk/openai-compatible` instances the name is also the
`providerOptions` key. The coding proxy, which has no Mastra, passes its effective
pair to `recordLlmUsage` directly.

## Health

An optional provider's `/health` rows exist only when it is configured, so there is
no permanently red row for a provider nobody uses. The Foundry probe proves token
acquisition and endpoint reachability, and names the credential kind, never an id
or a secret. The OpenRouter probe checks only the key (the key-info endpoint), not
the model listing (`lib/health.ts` says why).
