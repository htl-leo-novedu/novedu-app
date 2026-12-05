# App-hosted YAML Files

Teachers can author activity and fragment YAML in the app (`/files`) instead of
hosting it on GitHub or a blob store. Each file gets the URL
`<origin>/api/files/<name>`, which drops into a code like any other activity URL.
The bearer API channel (`GET /api/files`, `PUT /api/files/<name>`,
`novedu-cli files`) is in `docs/api.md`.

These must hold; each is explained below:

- Uploaded YAML is **teacher-only**: the raw `GET` answers only a teacher bearer,
  gated before any lookup (Raw GET and the access gate).
- The server reads app-hosted YAML from the database through `appHostedFetcher`,
  **never** by a loopback fetch (App-hosted URL resolution).
- `lib/file-store.ts` is the **only** module that touches `novedu_files`
  (Versions).
- An invalid file is **never** stored (Saving and validation).

## Raw GET and the access gate

An uploaded file may hold an exam's questions and its server-only `evaluation`
prompts, so students must not be able to read it, even when the name or URL leaks.
`GET /api/files/<name>` (`app/api/files/[name]/route.ts`) therefore serves the raw
YAML to a **teacher bearer only**: `novedu-cli validate` / `prompts` / `eval` on an
uploaded file, whose fetcher sends the stored session token (`docs/cli-prompts.md`).

- `requireBearerTeacher` runs **first**, before the name check and the store lookup,
  so an unauthenticated or student caller cannot probe which names exist.
- There is no cookie-session read: a browser opening the URL gets `401`. Teachers
  view a file on its edit page.
- The server's own loaders never call this route.

Teacher CRUD runs on two gated channels. The web pages call the server actions in
`lib/files-actions.ts`, each gated with `requireTeacherUserId()` (an effective
teacher, so student mode is denied; never `session.user.isTeacher`). The bearer
handlers (the raw GET, the `PUT` upsert and the `GET /api/files` list) ride the
`api/files` exclusion in `proxy.ts` and gate themselves with `requireBearerTeacher`.
Keep the routes and the proxy matcher in sync.

## App-hosted URL resolution

Every server path that reads activity YAML resolves URLs through **one** function,
`appHostedFetcher` (`lib/app-hosted-fetcher.ts`): the tutor (agent, student render,
the `anonymous` read), the quiz / writing / coding loaders (`loadAppHostedYaml`),
the save-time validator and code creation. A URL under `<origin>/api/files/` is read
from the database; anything else is fetched for real.

A loopback HTTP fetch to our own public origin is wrong twice over: a container may
not be able to reach that origin, and since the raw GET is teacher-only, it would
fail for the student paths anyway. Do not reimplement this resolution at a call
site. The module is plain (not `"use server"`) so every server module can import it.

## Saving and validation

`lib/file-service.ts` is the validate-then-store pipeline both channels call; auth
never enters it (each channel passes the verified `userId`). Saving and validity are
coupled by design: an invalid file is never persisted. The per-kind validators are
the registry in `lib/file-validators.ts` (`docs/codes.md`, "Three layers"). They also
gate on **provider availability**, so an activity naming a provider this server has
not configured fails at save time with `PROVIDER_UNAVAILABLE` instead of mid-chat
(`docs/ai-models.md`).

To validate the **unsaved** editor buffer, `validateFileContent` wraps
`appHostedFetcher` so the file being saved resolves to the buffer and sibling hosted
files still come from the database. The validate-only actions behind the editor's
Validate button run the same validation and never store anything.

On `/files`, every row whose kind is a code module (every kind except `fragment`)
links to `/codes/new?module=<kind>&file=<url>`.

## Versions

`novedu_files` is temporal and append-only: each row is one full version, the
active version is the single row with `valid_until IS NULL`, and update and delete
close the active row instead of changing it (`lib/db/schema.ts` has the
transitions). Rules on top of that:

- **At most one active version per name** is enforced in the database by a partial
  unique index, which also closes the race between two concurrent creates. Names are
  reusable after a delete.
- Delete is bulk-only (`softDeleteFiles`, one transaction; `docs/filtered-lists.md`).
- Files are never garbage-collected. The history also feeds the teacher Iterator
  badge (`lib/achievements/catalog.ts`, read through `lib/teacher-facts-store.ts` and
  `loadWriterVersions`).
- No foreign keys, as for every `novedu_*` table (`docs/database.md`).
- **"Owner" means the last writer**: the list's owner is the active version's
  `created_by`, so saving someone else's file makes you its owner.
- Names are flat today (`FILE_NAME_PATTERN`, `lib/file-name.ts`). The catch-all edit
  route (`app/files/edit/[...name]`) and the wide `name` column are kept ready for
  `/`-separated folder names.
- The list filters in the database through URL search params
  (`docs/filtered-lists.md`).
