# App-hosted Images

Teachers upload PNG, JPEG and SVG images, and 3D models as GLB, in the app and reference them by name from
quiz YAML (one optional image per question) or, for a model, from robot YAML
(`docs/robot.md`). A model is stored and served like an image. The bytes live under a configured
filesystem root (`IMAGE_STORAGE_ROOT`) and the app serves them itself through the
same-origin, cookie-session route `GET /api/image-content/<id>`. There is no
direct-to-storage traffic and no signed URL of any kind. Read this before touching
`app/images/**`, `app/api/images/**`, `app/api/image-content/**`, `lib/image-*.ts`,
`lib/images-actions.ts`, `lib/bounded-form.ts`, `components/content-image.tsx`,
`components/image-lightbox.tsx`, the image helpers in `lib/file-name.ts`, or the
`novedu_images` schema.

These must hold; each is explained in its section below:

- Image bytes are served **only** by `GET /api/image-content/<id>`, which re-checks
  the session and the active row on **every** request, a `304` included (Read route).
- Every response of that route, failures included, carries `nosniff` and a sandboxing
  `Content-Security-Policy`; SVG renders **only** through `<img src>`, never as inline
  markup (Read route; Display).
- Images are shared authenticated assets: the read route runs no `checkCode()`, checks
  no thread token and writes no user↔code link (Read route).
- `/api/image-content` is one of the three lasting cookie-session routes in the API
  namespace; never add another (Read route).
- The app never creates the storage root, `images/` or the sentinel, and there is no
  fallback directory (Storage).
- `lib/image-fs.ts` is the only code that touches the image files, and
  `lib/image-store.ts` the only code that touches the table (Storage).

## Layers

An image flows from upload to render through four seams, and a module only ever sees
the top one:

1. **Storage**: metadata in `novedu_images` through `lib/image-store.ts`, bytes under
   the root through `lib/image-fs.ts`.
2. **Management**: the teacher-only `/images` list and `/images/new` upload, mirroring
   `/files`, plus the bearer routes `GET /api/images` and `POST /api/images/<name>`
   for the CLI (`docs/api.md`).
3. **Resolution**: `ImageRef` → `resolveImageRef` → `ResolvedImage`
   (`lib/image-ref.ts`, `lib/image-resolve.ts`).
4. **Display**: `<ContentImage>` and the shared `<ImageLightbox>`.

The pages gate with `requireTeacherPage()` and the server actions with
`requireTeacherUserId()` (both effective teacher, so student mode is denied; never
`session.user.isTeacher`). The bearer routes gate with `requireBearerTeacher()`, which
has no student mode. There is no edit surface: an image is immutable, and changing one
means delete and re-upload under the same name.

## Data model

`novedu_images` is temporal and append-only, like `novedu_files` (`docs/files.md`).
Each row is one version of one image and holds metadata only. The stable identity is
the `name`; the surrogate `id` is per version and is what the byte URL is built from,
so a replaced image gets a new URL and the old one stays dead. The active version is
the row with `valid_until IS NULL`. `created_by` is whoever wrote that version, so the
list's "owner" is the **last writer**.

- "At most one active version per name" is enforced by the database: the partial
  unique index `ux_novedu_images_active_name` closes the create-time race. A name is
  reusable once its image is deleted.
- No foreign keys, as with every `novedu_*` table. Delete is soft and bulk-only, and
  rows are never garbage-collected.
- `blob_path` is a random UUID plus the MIME's extension, so it never collides and
  never leaks the teacher's chosen name into the object-key namespace.

## Storage

**The store** (`lib/image-store.ts`) owns all access to the table, so the
active-version filter lives in one place, and never throws. List filters run in SQL,
never in memory (`docs/filtered-lists.md`). The soft delete closes the rows in one
transaction and only then removes the objects, best-effort and outside the
transaction: a failed object delete never fails the delete, the object just lingers
for reconciliation.

**The filesystem adapter** (`lib/image-fs.ts`) speaks in opaque object keys (the
`blob_path`) and never hands a path upward. Its header comment covers the root
layout, the sentinel, the exclusive `mkdir` + temp + `rename` publish and the
symlink refusal. The rules behind it:

- **No fallback directory.** The adapter never creates the root, `images/` or the
  sentinel, not even for development. Writing into the container while the mounted
  share is away would lose data the moment it returns. A missing, wrong or unwritable
  root makes every image operation answer `unavailable`; the rest of the app keeps
  running.
- **Shared root.** Private podcasts live in `media/` (`docs/student-media.md`). The quiz audio cache keeps its MP3s in `tts/`
  (`docs/files.md`, "Quiz audio"). It shares the root check and the sentinel
  (`verifyStorageRoot`) and nothing else, so a missing `tts/` leaves images working, and
  the other way round.
- **Keys are server-generated** and checked against their exact shape before any disk
  access. Client-supplied names never reach the adapter.
- **No file locks**: the Azure Files SMB mount advises against them, which is why
  publishing relies on an exclusive `mkdir` and a same-directory `rename` instead.
- **The MIME is never sniffed.** The adapter measures only the byte length; the
  authoritative MIME is the declared one stored on the row.

## Upload

`createImageForUser` (`lib/image-service.ts`) is the one policy pipeline, shared by
the web action `uploadImage` (`lib/images-actions.ts`) and the bearer route
`POST /api/images/<name>`. Each channel gates itself and passes the user id in; auth
never enters the service, and neither does `revalidatePath`. Both channels send the
bytes through the app in one request: there is no upload slot and no confirm step.
Uploads are create-only (a taken name is `409`, no upsert, no PATCH), and the web
list's bulk delete is the only way to delete (`deleteSelectedImagesAction`; no bearer
delete route).

Allowed are `image/png`, `image/jpeg`, `image/svg+xml` and `model/gltf-binary` up to `MAX_IMAGE_BYTES`. The
size is checked before a byte is written and again by the adapter while streaming. The
upload form checks the same constant (`lib/file-name.ts`) before sending;
`lib/answer-images.ts` has its own same-named constant for student photos,
deliberately not merged.

**Object before row.** The object is published first and the row inserted after, so a
crash in between leaves an unreferenced object (harmless) and never a row pointing at
nothing. If the insert fails, the service deletes the object only when the failure is
**definite** (`classifyDbFailure`, `lib/db/errors.ts`). When the outcome is uncertain
(the connection broke and the insert may have committed) it leaves the object in place
and records the incident, because deleting it could orphan a committed row.

**Request bounds.** The web channel relies on Next.js: it compares `Origin` with `Host`
on every server-action POST (CSRF), and `serverActions.bodySizeLimit` in
`next.config.ts` bounds the request. The bearer route gates before reading any body,
then reads it through `readBoundedFormData` (`lib/bounded-form.ts`), a streamed counter
that never trusts `Content-Length`. No route handler calls `request.formData()`,
which is unbounded (guarded in `tests/unit/api-surface.unit.test.ts`).

## Read route

`GET /api/image-content/<id>` (`app/api/image-content/[id]/route.ts`) is the only
route that serves image bytes; `<id>` is the immutable version row id.

- **Session.** It sits behind the default `proxy.ts` cookie gate with no matcher
  exemption, and the handler still calls `getSession()` itself: the proxy is a redirect
  convenience, the handler check is the access control.
- **Active row on every request.** `getActiveImageById` re-reads the row on every
  request, so a deleted or replaced image stops being served at once. A conditional
  request answers `304` only after the session check and the row lookup both pass; a
  closed row `404`s it like a plain request. `Cache-Control: private, no-cache` with a
  strong `ETag` over the row id lets a browser keep a private copy it must
  revalidate; no shared cache may ever store the response.
- **Security headers on every response**, `200`, `304` and every failure:
  `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox;
  default-src 'none'`. With them, navigating straight to a hosted SVG cannot run
  script in the application document. The `Content-Type` is the row's stored MIME,
  never sniffed.
- **Shared authenticated assets.** Teacher-hosted images are not private per-teacher,
  per-user or per-code resources. Any signed-in user who holds an active row's URL may
  read it, also after the code that showed it has expired; the URL alone is useless
  without a session. So the route runs **no** `checkCode()`, verifies **no** thread
  token and writes **no** user↔code link. The quiz page still runs `checkCode()` before
  it hands out an image URL, and chat, grading and reports keep their own rules.
- **No token in the URL.** A browser `<img>` sends the same-origin cookie by itself,
  which is why a plain authenticated route suffices. The only fetcher of a resolved
  URL is a browser, through `<img src>` or, for a 3D model, the robot's camera: no server code, prompt builder, transcript or LLM
  provider ever fetches one. The absolute `url` that `GET /api/images` returns works
  only in a signed-in browser, so it is not a download endpoint.

`/api/image-content` is one of exactly three cookie-session routes in an otherwise
bearer-authenticated API namespace, beside `POST /api/chat` and the teacher-only
`/api/health` probe. It is a deliberate exception, not a precedent for another
(`docs/api.md`, `docs/auth.md`).

## Resolution and display

A module embeds an `ImageRef`: a hosted name (`hosted: true`), an absolute URL, or a
path relative to the module's base URL. `resolveImageRef` turns it into a
`ResolvedImage` leniently: an unknown or deleted hosted name yields `null`, and the
consumer simply omits the image. A hosted image's stored credit is the default; a
per-ref `credit` overrides it. `ImageRef` carries no secret (unlike a quiz's
`evaluation`), so a module's public projection may pass it to the browser unchanged and
resolve it just before render. `resolveModelRef` does the same for a 3D model. Each answers
`null` for a hosted name of the other type, so a quiz question that names a model has no
image, and the quiz preview tells the teacher.

`<ContentImage>` (`components/content-image.tsx`) renders the thumbnail that quiz
images use; it and the `/images` list's **View image** action (`app/images/image-row-actions.tsx`; not offered for a model)
open the same `<ImageLightbox>` (`components/image-lightbox.tsx`).

**SVG safety**: images render only via `<img src>`, never as inline SVG markup and
never through `rehype-raw`, so a hosted SVG cannot inject script into the page. The
`<img>` elements bypass `next/image` on purpose: hosted images come from the app's own
authenticated byte route, not from a public URL the optimizer could transform.

## Provisioning

`IMAGE_STORAGE_ROOT` is the one setting; each Azure stage's value and its share are in
`docs/azure-runtime-env.md`. `npm run images:init-root` (`scripts/init-image-root.mjs`,
helper `scripts/lib/image-root.mjs`) provisions a root explicitly
and idempotently, and refuses `/` and `/home`. It creates the root, the sentinel,
`images/`, `tts/` and `media/`, and leaves existing files alone, so running it again adds what an
older root lacks. The running app expects all four and creates none of them. Run it once
per root before the app serves images from it. A broken root is logged at startup (`instrumentation.ts`, never
fatal) and shows on the teacher-only `images` health probe (`checkImageStorage`,
`lib/health.ts`).

On Azure, each stage's container app mounts its own Azure Files share. The mount is
SMB and key-based (Azure Files mounts support no Entra/RBAC auth). The storage key
lives only in the Container Apps environment's storage definition, never in an app
setting or the repository, and the app itself holds no storage credential: it sees a
mounted directory through `node:fs`. An operator confirms that the container's
`nextjs` user (uid 1001) can write `<mount>/images`. CIFS ignores `chmod`/`chown`, so
this is a platform check the app cannot make for itself.

## Tests

The layers and the `@live` boundary are in `docs/testing.md`. The full lifecycle runs
in `e2e/image-management.live.spec.ts` (`@live @live-db`) against a temporary root the
harness provisions (`e2e/image-root.setup.ts`); `assertServerImageRoot`
(`e2e/image-root.utils.ts`) fails a spec when a reused dev server booted against a
different root. The spec covers the shared-asset policy
after code expiry and the malicious-SVG regression. `e2e/image-mount-smoke.live.spec.ts`
(`@live @live-storage`) is a manual, opt-in smoke test against a real mounted Azure
Files share (`IMAGE_SMOKE_ROOT`); it never runs in CI.
