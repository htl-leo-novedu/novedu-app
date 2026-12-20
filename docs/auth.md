# Authentication, teacher roles & student mode

Deep reference for the auth subsystem. Read it before touching `auth.ts`,
`lib/auth-*.ts`, `lib/demo-*.ts`, `lib/db/auth-mode-preflight.ts`, `NOVEDU_AUTH_MODE`,
`lib/session.ts`, `lib/db/auth-schema.ts`, `proxy.ts`, `app/sign-in/**`, `app/device/**`,
`lib/device-actions.ts`, sessions, teacher gating, or student mode.

The app is gated by **better-auth**. In an Entra build (the default, and every image a
stage runs) Microsoft Entra ID, single tenant, is the only sign-in provider. A **demo
build** replaces it with one-click sign-in as four seeded personas ("Demo mode").
Everything after the sign-in is the same in both. `auth.ts` builds the one instance
from a shared base plus exactly one mode block (`lib/auth-entra-options.ts` or
`lib/auth-demo-options.ts`); its comments and those blocks carry the per-option
reasons.

These must hold; each is explained in its section below:

- `proxy.ts` is **not** the authorization boundary. Every page, server action and
  route handler re-establishes the session itself (The gate).
- The session user id is **`novedu_user.id`**, never the Entra `oid` (The user id).
- `is_teacher` is **server-owned and fails closed** (Teacher role).
- Teacher-only cookie surfaces gate with **`requireEffectiveTeacher()`** (or
  `requireTeacherUserId()`), never `session.user.isTeacher` or `requireTeacher()`;
  bearer routes use `requireBearerTeacher()` (Teacher role; Student mode).
- Every server entry point uses exactly one auth channel, cookie or bearer, never both
  (Two auth channels).
- An Entra token is never exchanged for a session; sign-in is the browser redirect only
  (Entra access tokens).
- A demo build exists only as a demo build, serves only an allowlist under
  `/api/auth`, refuses real Entra settings, and each database belongs to one mode
  (Demo mode).

## The instance and its tables

- **Entra profile mapping.** `overrideUserInfoOnSignIn` rewrites `name` and `email`
  from the Entra profile on every sign-in. `user.image` is always null: the app never
  shows an avatar (the status bar renders initials) and skips the Graph photo fetch.
- **`given_name`** is a server-owned column beside `name`. better-auth drops every
  `input: false` field from `mapProfileToUser`, so the account hook that writes
  `is_teacher` writes it too, from the ID token's optional `given_name` claim (both app
  registrations request it, `docs/azure-runtime-env.md`). The start page greets with
  it. It never takes a word of `name`: the school tenant's display name lists the
  surname first.
- **Account linking by email** (trusted provider, no local email verification) is
  safe **only while the Entra app is single-tenant**. Revisit it before admitting a
  second tenant (comment in `lib/auth-entra-options.ts`).
- **`/api/auth/update-user` is disabled**, so nobody can rewrite the name teachers see.
- **Rate limits are sized for a class behind one IP** (`lib/auth-rate-limits.ts`).
  better-auth counts per client IP and path, and only in production. Its default of 3
  sign-ins per 10 seconds would lock most of a class out.
- **Tables** (`lib/db/auth-schema.ts`, a hand-maintained mirror of better-auth's
  schema; its header says how to check it after an upgrade):
  - `novedu_user`: one row per signed-in person; its `id` is what every
    `user_id`/`created_by` column across the `novedu_*` tables stores by value.
  - `novedu_session`: one row per live session, shared by the cookie and bearer
    channels.
  - `novedu_account`: the link to the identity provider; `account_id` holds the
    Entra `oid` (a demo persona's `credential` account holds the user id).
  - `novedu_verification`: better-auth's short-lived OAuth state during a sign-in
    round trip. It is why the session cookie is the only cookie better-auth sets.
  - `novedu_device_code`: CLI and Pi sign-in requests (`docs/api.md`).
- The foreign keys in the `novedu_*` space are `novedu_session.user_id`,
  `novedu_account.user_id` and `novedu_student_media.owner_id`, all `→ novedu_user.id ON DELETE CASCADE`. There are
  none between `novedu_*` and `mastra_*` (`docs/database.md`).

## Sessions

- **Database-backed, no cookie cache.** Every `getSession()` reads `novedu_session`,
  so a sign-out or a changed `is_teacher` takes effect on the next request on both
  channels. `getSession()` (`lib/session.ts`) is wrapped in React's `cache()`, one
  lookup per render.
- **A fixed 30-day window.** Sessions are never refreshed: a refresh emits a session
  `Set-Cookie` that `nextCookies()` would write into any response, including a bearer
  route's, planting the CLI caller's session in whatever browser triggered it (full
  reason in `auth.ts`).
- **Cookie.** The app's own prefix gives `novedu.session_token`, or
  `__Secure-novedu.session_token` under https; `proxy.ts` repeats the literal. The value
  is `${token}.${signature}`, URL-encoded, signed with `AUTH_SECRET` by better-auth's
  `makeSignature` (`e2e/session-cookie.ts` reuses it).
- **`AUTH_URL`.** Unset locally: better-auth infers the base URL from the request.
  Each stage sets it to its public URL (a value with a path is used as-is; a bare origin
  gets `/api/auth` appended). It is better-auth's `baseURL`, its trusted origin (so a
  browser POST such as the `/device` approval passes the origin check) and the
  cookie's host scope. Sign-in breaks if it names the wrong host
  (`docs/azure-runtime-env.md`).

## The user id

The session user id is **`novedu_user.id`**, never the Entra `oid` directly. The two
coincide for the user rows that migrations seed: those carry the `oid` as their id
(the value their `novedu_codes.created_by` and other columns hold). The `oid` itself
always lives in `novedu_account.account_id`. The callback matches an identity by
`(provider_id, account_id)`, so a seeded row links to the right person on its first
sign-in whatever its placeholder email. Anyone signing in for the first time gets a
random id. Nothing that joins on the user id needs to know which case it is.

## Teacher role

Teacher status comes from Entra **group** membership but is stored in a
**server-owned column**, `novedu_user.is_teacher`, not read off the token per request.

- The teacher group is `TEACHER_GROUP_ID`, a Microsoft 365 group. The app registration
  must emit it in the `groups` claim (`groupMembershipClaims` `All`, or
  `ApplicationGroup` with the group assigned). Under `SecurityGroup` it never appears
  and every teacher signs in as a student.
- The account hook in `lib/auth-entra-options.ts` recomputes `is_teacher` (and
  `given_name`) from the fresh ID token on every sign-in, before the session is
  created, so the role is never stale after a sign-in. `lib/teacher.ts` reads the
  claim without a signature check; its header says why that is safe.
- **Server-owned, fail-closed.** `input: false` keeps `is_teacher` off every API
  surface, and `update-user` is disabled. In an Entra build the hook is the only
  runtime writer. The two other writers are a demo build's persona seed (which
  replaces the hook there) and the e2e principal minting (`docs/testing.md`). A
  failure inside the hook is logged and the flag keeps its previous value, `false`
  for a new user: fail closed, never open.
- **Group overage.** When a user is in too many groups, Entra drops the `groups` array
  for a `_claim_names` pointer. `resolveTeacher` then **fails closed** (not a teacher);
  resolving it would need a Microsoft Graph call, which is not implemented. Prefer
  "Groups assigned to the application" in the app registration to avoid it.
- Gate teacher-only server actions and route handlers with
  **`requireEffectiveTeacher()`** (`lib/student-mode.ts`), which honours student mode.
  `requireTeacher()` (`lib/session.ts`) checks only the raw role; it exists to gate
  entering student mode. Bearer routes read the same column through
  `requireBearerTeacher()` (`docs/api.md`).

## The gate

- **`proxy.ts`** only checks that a session cookie is **present**: no signature check,
  no database call. Without one it redirects to `/sign-in?callbackURL=…`. It repeats
  the cookie prefix instead of importing `auth.ts`, which would drag the database pool
  and provider credentials into the gate; keep the two literals in sync.
- A cookie that resolves to no live session (garbage, foreign, expired, deleted) passes
  the gate, and the page renders **signed out** with a "Sign in" control. The layout
  never redirects.
- It is **not** the authorization boundary. Every page, server action and route handler
  re-establishes the session itself (`getSession()` / `requireEffectiveTeacher()` on
  the cookie channel, `requireBearerUser()` / `requireBearerTeacher()` on the bearer
  channel).
- **Matcher exclusions.** Every bearer or public route needs its own **path-bounded**
  exclusion in the matcher (`(?:/|$)`, never a blanket prefix); `proxy.ts`'s comment
  lists each one and why. The cookie-session route `GET /api/image-content/<id>` is
  deliberately **not** excluded: it stays behind the gate and calls `getSession()`
  itself (`docs/images.md`).
- **`/sign-in`** accepts only an app-relative `callbackURL`: it must start with `/`
  and its second character may be neither `/` nor `\`. `//host` and `/\host` are
  protocol-relative to a browser and would make the sign-in an open redirect
  (`safeCallbackURL`, `app/sign-in/page.tsx`).

## Sign-out

The Microsoft provider sets `prompt: "login"`, so a new sign-in always asks Entra for
fresh credentials even while a Microsoft SSO session is active. On a shared computer,
clicking sign-in after a teacher signed out must not silently sign the next person in
as that teacher.

`signOutAction` (`lib/auth-actions.ts`) deletes the student-mode cookie, then the
session row and cookie, and redirects to `/sign-in`. It ends the Novedu session only,
not the browser's Microsoft session.

## `/device`

The CLI and Pi both give the user a full approval link (`/device?user_code=…`).
The client on the stored request determines both what the page asks the user
to approve and which credential can be issued. Pi approval must never create
a session, even temporarily. See the device flow in `docs/api.md`.

- Viewing the link while signed in **claims** the code for that user
  (`auth.api.deviceVerify`). Approving or denying fails with "not claimed" unless the
  same user viewed it first, so only the person who opened the link can approve it.
  Anyone else sees no buttons.
- The decisions are server actions in `lib/device-actions.ts`.

## Two session channels

A better-auth session reaches the app through one of two channels. A route
must never accept both.

1. **Browser cookie sessions** (this doc): the session cookie, the `proxy.ts` gate,
   teacher gating via `requireEffectiveTeacher()`.
2. **CLI / API session-token bearer** (`docs/api.md`): the same session token as
   `Authorization: Bearer …`, validated per request by `lib/api-auth.ts`
   (`requireBearerUser` / `requireBearerTeacher`), on routes excluded per path from
   the proxy matcher. **Only** the `Authorization` header reaches better-auth, so a
   browser cookie never authenticates this channel. Same identity and `is_teacher`
   column, but **no student mode** (it is a cookie): the bearer path always sees the
   caller's real role.

## Entra access tokens

An Entra token is not a session and opens neither channel. The one exception is
`/api/coding/activities`, which accepts an access token from the TypeScript playground
(`docs/api.md`, "Coding bearer and school login"): its students are already signed in
with the school account, and that login should be enough to pick an activity.

Such a token carries the same issuer and `aud` as a Novedu ID token, and for a teacher
the same `groups` claim. better-auth can exchange an ID token for a session
(`idToken` in the body of `/sign-in/social` and `/link-social`) and checks only
signature, issuer, audience and age, so the playground's token would buy a full
session, a teacher's included. `disableIdTokenSignIn` in `lib/auth-entra-options.ts`
turns that exchange off. Never enable it while another app can get tokens for Novedu.

## User display names

Every surface that shows a user id shows **`novedu_user.name`**, which better-auth
overwrites from the Entra profile on every sign-in. There is no app-level write path or
per-request upsert.

- **Read by LEFT JOIN, with a raw-id fallback.** Lists resolve names in the same query
  that loads their rows, joining `novedu_user` by value (shared helper:
  `lib/db/owners.ts`). An id with no user row shows the raw id, kept as the element's
  hover `title`.
- **No garbage collection.** User rows are never deleted, whatever happens to codes.
- **Anonymity.** A name is shown only where the id already is; `getCodeStats` nulls
  both for anonymous codes. The one deliberate exception is the reports inbox: a
  student who files a report waives their own anonymity on the form, so the reporter's
  name shows even on an anonymous code, and no other student's ever does
  (`docs/reports.md`).

## Student mode

A real teacher can view the app as a student ("View as student"). The state is an
unsigned httpOnly cookie bound to the session that entered the mode; it only
restricts, never grants (`lib/student-mode.ts` explains the design).

- Derive **all** teacher gating and display from **`getTeacherView()`** or its
  shorthands (`isEffectiveTeacher()`, `requireEffectiveTeacher()`,
  `requireTeacherUserId()`) in `lib/student-mode.ts`. Never use
  `session.user.isTeacher` or `requireTeacher()` directly: they ignore the mode.
  `tests/unit/teacher-gate.unit.test.ts` confines both to an allow-list of files.
- Every server action is a public endpoint. `tests/unit/server-action-gates.unit.test.ts`
  lists each export of a `"use server"` module with the gate it must call; a new
  action lands with its row.
- Every export except the raw cookie read `isStudentMode` delegates to
  `teacherViewForSession`, so the rule ("real teacher AND not simulating") has exactly
  one definition.
- Use a session-taking form (`teacherViewForSession`, `effectiveTeacherForSession`)
  only on a hot path that already holds the session, such as the chat runtime route
  (`docs/chat.md`). Both treat `null` as a non-teacher.
- **Entering** the mode needs `requireTeacher()`, the real role, since the effective
  check is false once the mode is on. **Exiting** is ungated: it only restores rights
  the session already has (`lib/student-mode-actions.ts`).
- The cookie name lives in the import-free `lib/student-mode-constants.ts` so e2e specs
  can set it (`studentModeCookie`, `e2e/principal.utils.ts`).

## e2e session minting

e2e tests skip the interactive login by inserting real session rows and signing the
cookie with better-auth's own `makeSignature` (`e2e/session-cookie.ts`), so nothing
re-implements the cookie format; the setup is in `docs/testing.md`.

## Demo mode

A **demo build** signs people in without Entra. It exists for evaluators, training
setups and contributors without an Entra app registration. Because it is a sign-in
bypass, it exists **only in demo builds**, and each database belongs to exactly one
mode. After sign-in nothing differs: the same `is_teacher` column, database sessions,
student mode, sign-out and CLI device flow.

What a visitor sees:

- `/sign-in` offers one button per persona (`app/sign-in/demo-sign-in.tsx`), with a
  line saying anyone who can open the page can sign in as anyone. The personas
  (`lib/demo-personas.ts`) are two teachers, Anna Berger and Lukas Huber, and two
  students, Mia Gruber and Noah Wagner. Two teachers show that codes are scoped to
  their creator; two students show the per-student views. Their password is public.
- An undismissable DEMO ribbon on every page, `/sign-in` and `/device` included
  (`components/demo-ribbon.tsx`).

The safeguards, and why each exists:

- **Frozen at build time.** `NOVEDU_AUTH_MODE` is read only by `next.config.ts`
  (`lib/auth-mode.ts`) and re-emitted through `config.env`, so every branch site's
  literal `process.env.NOVEDU_AUTH_MODE === "demo"` folds to a constant and an Entra
  build carries no demo code. Demo modules load only by `await import()` inside such a
  branch; `tests/unit/auth-mode-guard.unit.test.ts` enforces both. A built image keeps its
  mode whatever the runtime environment says, and `next dev` reads it once, so
  **changing the mode needs a dev-server restart**.
- **An allowlist under `/api/auth`.** The personas are shared by every visitor, so any
  endpoint touching one's own account or sessions would leak between visitors (listing
  or revoking sessions, changing the password). The auth route answers only
  `lib/auth-demo-allowlist.ts` and 404s the rest; its unit test pins the list against
  every endpoint the installed better-auth exposes, so a better-auth bump that adds one
  fails until someone classifies it.
- **The env lock** (`lib/demo-env-lock.ts`) refuses to start, or to build, with any
  Entra setting or a `novedu.at` `AUTH_URL`, so a demo build never runs with a real
  installation's settings. It runs at boot and again when the auth instance is built,
  which includes `next build` (the Dockerfile sets Entra placeholders only for Entra
  builds). Accepted false positives: an `AZURE_CLIENT_ID` exported in the shell, or a
  contributor `.env` with Entra values; blank them in `.env.local`.
- **One mode per database** (`lib/db/auth-mode-preflight.ts`). better-auth resolves a
  session from its row without asking how it was created, so an Entra build on a demo
  database would honour demo sessions, and a demo build on real data would let anyone
  in. Each build refuses a database holding the other mode's accounts, read-only and
  before migrations. A local contributor running both modes needs two databases. A
  future sign-in method that creates `credential` accounts in an Entra build must
  revisit this check.
- A refused boot (env lock or preflight), like any failure in `instrumentation.ts`,
  leaves the process up but answers **every** request with `500`, sign-in included.
- **The seed** (`lib/demo-seed.ts`) resets the personas' rows on every boot; in a demo
  build it is the only writer of their `is_teacher`, since the Entra hook is not
  registered.
- **Build markers.** `scripts/ci/check-demo-markers.mjs` greps compiled output for two
  demo-only literals, and CI expects them absent from every Entra build and image
  (`docs/testing.md`). The behavioural proof that an Entra build has no email
  sign-in is the e2e assertion in `e2e/sign-in.spec.ts`.

Running it, from source or as the `:demo` image with `compose.yaml`: `README.md`,
"Try Novedu locally".
