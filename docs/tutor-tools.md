# Built-in tutor tools

Opt-in, server-side LLM tools for tutor activities. A tutor YAML grants tools with a
top-level `tools:` list of well-known names, and the tutor agent exposes the
granted tools available in that chat. Off by default: a tutor without `tools:` gets no tool surface at
all. The tools and what they do are listed in `activities/tutors/README.md`.

## Pure catalog vs Mastra binding

The code is split across the CLI-bundling boundary:

- **`lib/tutor-tools/`** is the pure catalog: the name enum (`names.ts`) and, per
  tool, the model-facing description, zod schemas and a pure `execute` with its
  effects injected (`catalog.ts`). It is CLI-bundled: `names.ts` is imported by the
  tutor schema, so the whole directory sits inside the prompt-dump grep guard
  (`lib/prompt-dump.unit.test.ts`). **Nothing in `lib/tutor-tools/` may import
  `app/**`, the DB or `lib/llm/model.ts`, or carry `"use server"`.** Node builtins
  are fine. Changing it warrants a CLI release (`docs/cli-publish.md`).
- **`app/mastra/tutor-tools.ts`** is the only place catalog entries meet
  `createTool` and receive their server-side effects.
  `app/mastra/tutor-agent.ts` picks the granted subset per request.

## Stateful tools

A tool whose catalog entry sets `stateful: true` (today: `board`) needs what its
earlier calls in the same thread left behind. Its executor stays pure: the binding
passes in the inputs of the tool's earlier successful calls (`priorCalls`), and the
executor rebuilds its state from them. Stateless tools get `NO_PRIOR_CALLS`.

Nothing new is stored: the state IS the replay of the thread's stored tool calls,
read from all of the thread's messages (not just the agent's memory window) plus
this run's calls not stored yet (`priorCallsFor` in `app/mastra/tutor-tools.ts`). A run without a thread (the eval
tutor, `docs/cli-eval.md`) uses only its own calls.

## Invariants

- **The name enum is the validation seam.** An unknown tool name is a
  `TUTOR_SCHEMA_ERROR` everywhere the tutor schema runs: file save and code create
  (`lib/file-validators.ts`), the runtime loader and `novedu-cli validate`. The CLI
  bundles the same enum, so there is no second list to update.
- **The platform never mentions tools in the prompt.** The prompt is used verbatim;
  authors reference granted tools in `tutor_instructions` themselves. Validation
  warns (`UNMENTIONED_TOOL`, `lib/tutors/load.ts`) when a granted tool's name appears
  nowhere in the prompt, and `novedu-cli prompts` lists the granted tools so the dump
  stays a faithful picture of what the model receives.
- **Tool grants are independent of the LLM.** `tools:` is top-level, not part of
  `llm:`: a code's LLM override replaces the `llm` pair wholesale and never touches
  the tool selection. The code row knows nothing about tools.
- **Paid effects require an explicit server binding.** Only verified Novedu tutor
  chat supplies the session owner's one-use `create_media` binding. The agent
  selects it only with a grant. CopilotKit omits it. The eval tutor validates
  the same input and simulates success. Unbound execution returns unavailable.
  Usage attribution never authorizes a tool (`docs/student-media.md`).
- **Metering is content-free.** Tool executions surface as `TOOL_CALL` spans that
  `app/mastra/usage-exporter.ts` counts. Tool arguments and results must never reach
  telemetry or the usage tables.

## Adding a tool

1. Add the name to `TUTOR_TOOL_NAMES` (`lib/tutor-tools/names.ts`).
2. Add the catalog entry (`lib/tutor-tools/catalog.ts`): a description written for
   the model, zod input/output schemas, a pure `execute` (with `stateful: true` if it
   needs the thread's prior calls). A missing entry is a type error.
3. Unit-test the executor exhaustively (`lib/tutor-tools/catalog.unit.test.ts`).
4. Run `npm run generate:schemas` and commit the updated
   `activities/tutors/tutor-yaml.schema.json`; the drift-guard unit test
   (`lib/schema-gen/generated-schemas.unit.test.ts`) fails CI otherwise.
5. Document it in the tool tables of `activities/tutors/README.md` and the
   teacher-docs tutors chapter (`novedu-teacher-docs` skill).
6. Cut a CLI release, since `lib/tutor-tools/` is bundled.

A tool with side effects also needs an explicit rule for each runtime and evals.
