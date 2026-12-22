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
- Quiz audio reaches Azure Speech only on a teacher's explicit generation request (Quiz
  audio). Student podcasts follow their own rules (`docs/student-media.md`).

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

## Preview Quiz Questions

`/files/preview?url=<quiz URL>` shows every question of a quiz as students see it,
without a code and without an attempt. It stops before the answer. It takes any quiz URL,
because most course material lives on GitHub: a saved file is just the URL the row action
and the editor link pass in. The page and its actions (`lib/quiz-preview-actions.ts`)
check the teacher first, then the URL (`parseActivityUrl`, `lib/code-store.ts`), and only
then fetch.

- **The saved copy counts.** The editor opens the preview in a new tab, so unsaved edits
  stay where they are and are not previewed. Recordings would otherwise be made for text
  nobody publishes.
- **Questions keep the file's order**, whatever `shuffle` and `question_count` say, and
  the included questions of a compound quiz are in the list.
- Opening the page only looks recordings up. It never generates one.

## Quiz audio

The recordings of listening questions (`docs/codes.md`, "Quizzes") are plain files:
`<IMAGE_STORAGE_ROOT>/tts/<sha256>.mp3`, beside the images (`docs/images.md`,
"Provisioning"). `lib/speech/audio-cache.ts` is the only code that touches them, and
`lib/speech/quiz-audio.ts` holds the one set of rules behind the student's player, the
preview and the teacher API.

- **The name is the content.** The hash covers the language, the words, the voices in order,
  the model and the output format (`lib/speech/input.ts`). Two quizzes with the same
  speech share one file, wherever they are hosted. New words mean a new file, while a new
  question or rubric does not. There is no database row to keep in step.
- **Recordings belong to all teachers.** Any effective teacher may generate or delete any
  of them. Deleting one takes it from every quiz that speaks the same words, which the
  dialog says.
- **Quiz audio generation is always a teacher's choice**, per question: the preview and
  `POST /api/codes/<code>/generate-audio` (`docs/api.md`). Saving, validating, minting a
  code and a student's Play never generate. "Generate all audio" is the browser or the
  CLI going through the questions one by one, so there is no server-side job to lose.
- **A storage problem is not a missing recording.** Only a missing file in a healthy
  `tts/` directory counts as missing. A lost mount must never lead to paying for
  everything again.
- **Two teachers at once** may both pay for the same recording. Both write the same
  content under the same name, so the loser's copy does no harm. A lock over Azure Files
  would cost more than it saves.
- **Nothing is cleaned up automatically.** Old recordings stay until a teacher deletes
  them in the preview or an operator empties `tts/`. Deleting files there is safe: the
  question then reads as missing and can be generated again.

Whether a stage can generate, and as whom, is in `docs/azure-runtime-env.md`
("Quiz audio"). Stored recordings play on every stage.

## Versions

`novedu_files` is temporal and append-only: each row is one full version, the
active version is the single row with `valid_until IS NULL`, and update and delete
close the active row instead of changing it (`lib/db/schema.ts` has the
transitions). Rules on top of that:

- **At most one active version per name** is enforced in the database by a partial
  unique index, which also closes the race between two concurrent creates. Names are
  reusable after a delete.
- Delete is bulk-only (`softDeleteFiles`, one transaction; `docs/filtered-lists.md`).
- **Deleting a file deletes the codes that use it**, any teacher's, with all their data
  (`deleteCodesAndData`): a code without its file only shows students an error. The dialog
  names those codes first, and `deleteSelectedFilesAction` refuses when a code it did not
  name uses the file by then. Codes go before the files, so a failure is safe to repeat.
- Only a code's own `file_url` counts for that. **Other uploaded files that build on a
  deleted one** (a fragment library, an included quiz, an embedded text) are only named in
  the dialog (`lib/file-references.ts`): they and their codes stay, and stop working. Files
  outside Novedu, such as on GitHub, are not checked, which the dialog says.
- Files are never garbage-collected. The history also feeds the teacher Iterator
  badge (`lib/achievements/catalog.ts`, read through `lib/teacher-facts-store.ts` and
  `loadWriterVersions`).
- `novedu_files` has no foreign keys; `created_by` and `closed_by` join by value
  (`docs/database.md`).
- **"Owner" means the last writer**: the list's owner is the active version's
  `created_by`, so saving someone else's file makes you its owner.
- Names are flat today (`FILE_NAME_PATTERN`, `lib/file-name.ts`). The catch-all edit
  route (`app/files/edit/[...name]`) and the wide `name` column are kept ready for
  `/`-separated folder names.
