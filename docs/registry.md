# Activity registry & `codes sync`

The **activity registry** is a hand-written YAML file that lists every novedu
activity a publication embeds. `novedu-cli codes sync` reconciles it with the
server and writes a committed **lock file** mapping each key to a code. Code lives
in `lib/registry-schema.ts` (the format), `cli/src/registry.ts` (parsing),
`cli/src/sync.ts` (the pure engine) and the `sync` subcommand in
`cli/src/commands/codes.ts`; the integration test's fake `/api/codes` is in
`test-fixtures/serve.mjs`. Codes themselves are `docs/codes.md`; the bearer channel
the command speaks is `docs/api.md`.

## Why

A publication that embeds activities (the driving case is the Creative Coding
Quarto book, `rstropek/ddp-ts-p5-beginner-course`) needs a code at every reference
site. Minting each one by hand does not scale to dozens of activities, and
`novedu_codes` offers the publication no readable key → code map. The registry
plays the role of BibTeX: stable keys for activity URLs and their minting
parameters, and `codes sync` turns them into a generated map.

Sync runs on the author's machine with the usual CLI auth whenever the registry or
an activity YAML changes. The publication's render step only reads the committed
lock file and never calls the API.

## Registry file format

Hand-authored, it lives in the **consumer** repo. The format is owned here, and
`lib/registry-schema.ts` is its zod source of truth.

```yaml
base-url: "https://raw.githubusercontent.com/<owner>/<repo>/refs/heads/main/"
activities:
  quizzes:
    welcome:
      file: 0010-introduction/0010-welcome-quiz.yaml
      moodle: true
  tutors:
    some-tutor:
      url: https://example.com/hosted/tutor.yaml
```

Rules worth knowing beyond the schema:

- Entry keys are **unique across all groups**, because the lock namespace is flat.
- An unknown **group** name is an error: a typo would silently drop every entry
  under it.
- There is no `defaults` section; every entry states its own parameters. An unknown
  **root** key such as `defaults:` is silently ignored (the root is a loose object),
  so a `defaults:` block has no effect and raises no error.
- `moodle: true` (students can hand in results to Moodle, `docs/moodle.md`) is
  allowed **under `quizzes` only** and is **mint-only**: it is sent when a code is
  minted and is never part of the match.
- Duplicate resolved URLs across entries are allowed on purpose: two keys may mint
  distinct codes for one YAML (different windows, or one activity linked from two
  chapters with separate statistics).
- Window bounds must be whole seconds and `note` is trimmed, both so a stored code
  compares equal to the entry that minted it (see the comments in
  `lib/registry-schema.ts`).

**Tolerance.** Unknown extra properties are accepted and ignored at root, group and
entry level, so authors can annotate freely and a newer registry keeps working with
an older CLI. Inside a group, only values that are **not mapping-shaped** count as
annotations. Anything mapping-shaped is an entry and must be valid, and an empty
value (`welcome:` with its fields mis-indented) is an error. Silently dropping
something that looks like an entry is the failure this format exists to prevent.

### Editor schema

`activities/registry/registry-yaml.schema.json` is generated from zod
(`RegistryYamlSchema` in `lib/registry-schema.ts`, via `npm run generate:schemas`)
and guarded by the drift test in `lib/schema-gen/generated-schemas.unit.test.ts`.
Do not hand-edit it.

Two divergences from CLI validation are deliberate, and neither should be "fixed":

- A misspelled entry field (`fil:`) is **not** flagged. Root and entry are
  `z.looseObject` because unknown properties are accepted by design; making them
  strict for the editor would misrepresent the format.
- A non-mapping annotation inside a group (`section: "Part 1"`) **is** flagged,
  because the schema expects an entry at every key. The CLI still ignores it.

The rules a JSON Schema cannot express stay CLI-only: cross-group key uniqueness,
`base-url`'s trailing slash, `end` after `start`, and URL resolution. `codes sync`
is the authority.

## Lock file

CLI-generated and **committed**. It holds one namespaced map (`activity-codes`),
keys sorted so a re-run writes a byte-identical file. It holds codes only:
consumers already know the server origin, and `codes sync --json` prints full URLs
for anyone who needs them.

The lock is fully rewritten on every sync. Keys removed from the registry disappear
from it; their server codes are untouched and only **reported** as orphaned.

## Sync semantics

- **Validate before any server call.** Any registry issue aborts with exit 1 and
  every issue reported at once, so a typo never leaves half a class's codes minted.
- **Match, never modify.** An entry matches a code when URL, module, window (as
  instants) and the whole LLM override (reasoning level included) are equal; see
  `matchEntry` and `selectMatches` in `cli/src/sync.ts` for the exclusions and for
  how keys keep their published code. Changed parameters mint a **new** code.
  Existing codes are never modified or deleted: the API has no code-update
  endpoint, and that stays out of scope. The old code keeps working and is only
  reported as superseded; retiring it is a deliberate act in the web app.
- **A failed entry keeps its previous code** in the lock, so a transient server
  error never breaks the consumer's build. The run continues past a failed mint and
  exits 1.
- **Output contract.** Human-readable report by default, structured with `--json`.
  Hard failures (invalid registry, no token, unreachable server, unwritable lock)
  stay on the CLI's usual contract in both modes: JSON on stderr, exit 1. A
  per-entry `failed` outcome is part of the report, not of that contract.

**No server-side changes.** `GET /api/codes` already returns every field matching
needs, so matching is entirely client-side. A `?fileUrl=` filter on the listing is a
possible later optimization, not a requirement.

**Hand-maintained copies.** `lib/registry-schema.ts` duplicates two server limits it
cannot import (`lib/code-store.ts` is server-only): the note length and the model
length. Update them when the server's limits change. The server re-checks both; the copies
only turn a guaranteed rejection into an offline error.

## Consuming the lock file

The reference consumer (the Quarto book) lists the lock under `metadata-files` in
`_quarto.yml`, so `activity-codes` becomes document metadata. Its quiz shortcode
takes a registry **key** and looks the code up there; an unknown key fails the
render with a message telling the author to run `codes sync` and commit the lock.

### Audio of listening quizzes

`codes sync` generates no audio: it works from the registry and never reads a quiz's
questions. The lock file closes the gap, because it maps a key to the code
`codes generate-audio` needs. After publishing changed quizzes, an agent:

1. takes the changed quiz files from the Git diff, plus every registered quiz that
   includes one of them through `quiz_files`,
2. finds their keys in the registry and the codes in the lock,
3. runs `novedu-cli codes generate-audio <code>` for each. With `--question
   <alias>/<id>` it names only the changed questions.

Two keys for the same quiz share their recordings, so one of the codes is enough.
