# Usage dashboard

The teacher-only page at `/usage` (the **Usage** entry in `components/nav-menu.tsx`)
that reads the usage metering table `novedu_usage_by_code` (docs/usage-metering.md).
Its token bar chart is meant for reuse on single-code stats pages (see "Extending it").

Read before touching: `app/usage/**`, `lib/usage-stats-store.ts`, `lib/usage-range.ts`,
`lib/usage-cost.ts` + `lib/usage-cost-lookup.ts` (the two cost cards),
the shared chart building blocks in `components/charts/**` and
`components/dashboard-{ui,skeletons}.tsx` (also used by the LLM diagnostics page,
`docs/diagnostics.md`), and the `--chart-*` tokens in `app/globals.css`.

## What it shows

A token-over-time bar chart with a table of the same buckets (newest first), pies by
module, code, model and LLM provider, two KPIs (chats, quiz answers graded), two
cost cards and the youth protection card. Each section's file says what it renders.

- One **time filter** (`Last 24 hours / 7 days / 30 days / 365 days`, the `?range=`
  search param) governs **every** panel, KPIs included. `page.tsx` snaps one `now`
  for all sections, so they describe the same window.
- The **provider pie is the cost split**. Model ids are not provider-disjoint (one
  id can be served by more than one provider), so the model pie cannot stand in
  for it.
- A **`cli-eval` code / `eval` module** slice is a teacher's `novedu-cli eval` run.
  The `/api/eval/*` routes meter it under that sentinel code, which has no
  `novedu_codes` row (so it shows by its raw code) and cannot collide with a minted
  10-character code (`docs/cli-eval.md`).

## Youth protection

The card (`app/usage/youth-protection-section.tsx`) shows the range's answered
checks, their input tokens and a cost estimate, across all codes. It reads only the
`yp_*` columns, so every other panel describes chat tokens alone, and its cost is
never added to the cost cards.

- The price is one constant in that file, OpenAI's list price for the Decisions API
  ($0.10 per 1M input tokens, output free). The model has no price list the
  OpenRouter lookup could match, so this is the one fixed price on the page; change
  the constant when the price changes.
- With no checks in the range it says so, or, while the check is off on the server,
  that it is off.

## Time model

Everything on the server is **UTC**: the `hour` column is a top-of-hour UTC bucket,
and `lib/usage-range.ts` builds UTC windows, buckets and labels.

Only **hourly** buckets (the 24h range) are relabelled in the **viewer's time zone**,
in the browser, by `app/usage/local-hour.tsx`, from the bucket's ISO key. The server
is never told the zone. For whole-hour offsets a UTC hour is a whole local hour, so boundaries and
labels still line up. **Day and month** buckets keep UTC labels: a UTC day is not a
local day, and relabelling it would misdate the hours around midnight. Showing local
days would need the viewer's zone on the server, bucketing in that zone in SQL.

The server render and hydration use the UTC labels; the first client render after
hydration switches to local time, so there is no hydration mismatch.

## Loading model

The dashboard is **server-first**: each section is an async server component that
reads `lib/usage-stats-store.ts` directly and passes props to thin client chart
children. There is deliberately **no client `fetch('/api/*')`** and so **no
`/api/usage/*` route to gate**: the page's `requireTeacherPage()` is the whole gate.
Keep it that way; a new data path goes through the store, not a new route.

Each section streams behind its own `<Suspense>`, keyed by range. The store follows
the never-throws contract of `lib/code-stats-store.ts`: a failed read shows that
panel as "unavailable" instead of crashing the page.

## Cost estimate

Up to two cards, both ballparks at OpenRouter's list prices, both fed by
`getModelTokensForProvider` (tokens per model for one provider). The pure matching
rules are `lib/usage-cost.ts`, the fetches `lib/usage-cost-lookup.ts`.

- **They are never added up.** One is money spent, the other a market value.
- **Azure Foundry usage is in neither**: its `model` is a deployment name, which no
  public price list knows.
- **A model is never priced by a guess** (similar names can differ several-fold in
  price). A model that does not match is left out and named, with its tokens, in a
  warning. There is no override list.

### OpenRouter spend

What the **OpenRouter** tokens of the range cost, billed for real (on the stages
through BYOK to Azure, docs/azure-runtime-env.md). The recorded model is OpenRouter's
own id, so the match is one step.

New input is priced at `pricing.input_cache_write` when the model lists one. On
OpenAI's models almost every prompt token that is not a cache read is a cache write,
and the metering cannot split the two: the ai-sdk's OpenAI-compatible usage
conversion drops OpenRouter's `cache_write_tokens`, so writes land in
`input_tokens_new`. OpenRouter's BYOK fee and the provider's own invoice are not
modelled. This is the price basis OpenRouter's budget counts BYOK spend at, but per
stage, while the workspace budget is shared.

### SCCH market value

Shown only where the optional SCCH provider is configured (`docs/ai-models.md`).
SCCH tokens cost Novedu nothing. The card answers "what are these tokens worth
on the open market?": the SCCH tokens of the range at OpenRouter's list prices for
**the same models**, matched in two steps (SCCH's Hugging Face id → its
`base_model` → the OpenRouter entry with that `hugging_face_id`). It is never a
bill; the card's subtitle and `?` tooltip say so.

### Speed and failure

Each card is its own Suspense section, so nothing else waits for the lookups.
OpenRouter unreachable → both cards show "unavailable"; a failed Hugging Face lookup
→ that model is unmatched. The requests are plain public GETs carrying model ids
only: no key, no user data, nothing through `lib/llm/`. The stages need outbound
HTTPS to `huggingface.co` and `openrouter.ai`; without it only the cards degrade.

Responses stay in Next's data cache for a day. The page's `force-dynamic` does not
override a fetch's own `next.revalidate`. Locally the dev server's data cache
(`.next/dev/cache/fetch-cache`) keeps the e2e fixtures' responses too, and Next
serves an entry older than a day once more while it refreshes it, so the first
local run after a change to the fixtures' price list can still see the old list.

## Charts & palette

Recharts is client-only (every chart is a `"use client"` child fed by props). It
renders with inline SVG styles and ships **no global stylesheet**, so it adds no
unlayered CSS and leaves the `@layer` order alone (docs/styling.md).

Colours follow docs/styling.md: the dataviz-validated hues live **only** as
`--chart-*` tokens in `app/globals.css` (shadcn's `--chart-1..N` naming), with their
own dark-mode steps; components carry **no bare hex**. An SVG `fill` attribute does
not resolve a CSS custom property, so `components/charts/chart-colors.ts` reads the
tokens and hands Recharts concrete strings, re-reading them on a theme change.

The shared building blocks in `components/charts/` serve this dashboard and the LLM
diagnostics page. Each chart stays a plain Recharts component composed from them;
there is no generic chart abstraction.

The code, model and provider pies show the top 9 plus "Other". Only the first 8 hues
are CVD-validated and a 10-slice pie is at the readability limit. The 9 is passed to
`foldTopN` at each call site in `lib/usage-stats-store.ts` and is its default in
`lib/usage-range.ts`, so change all four if a
ranked bar or a top 8 is preferred later. The bar chart's table and the pies'
legends keep the two sub-3:1 hues legible.

## Anonymity

`novedu_usage_by_code` carries **no user id**, so nothing the dashboard reads can
link a student to an activity. Code slices are labelled with the teacher's own note;
the "Chats" KPI counts threads, never students. No message, prompt content or PII is
read. The cost cards send only model ids to Hugging Face and fetch OpenRouter's
public list.

## Testing

Store, range and cost logic have unit tests next to their files; the charts render
in the `component` project through `tests/render-chart.tsx`.
`e2e/usage-dashboard.live.spec.ts` (`@live-db`, runs in CI) seeds usage rows and
checks the cost cards' figures against the fixtures server's fake price lookups;
`e2e/usage-dashboard.spec.ts` is the hermetic access-denied check. See
docs/testing.md.

## Extending it

- **A new chart or KPI**: a store function (one query, aggregated in SQL), a client
  chart child fed by props, and a section behind its own `<Suspense>`.
- **Single-code stats page**: call `getTokenTimeSeries({ code })` from a server
  component and render `<TokenUsageBarChart>` with the result.
