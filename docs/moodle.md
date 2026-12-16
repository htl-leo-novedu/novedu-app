# Moodle hand-in

Novedu is an LTI 1.3 tool with the grade service (AGS) for one Moodle per Novedu
instance. A teacher switches hand-in on for a quiz code and adds the "Novedu"
activity in a Moodle course. A student who opens that activity links their Moodle
account to their Novedu account once, takes the quiz and hands the result in to
Moodle's gradebook from the Finish page. No Moodle plugin, no Moodle password or
API token.

Read it before touching `lib/moodle-*.ts`, `app/lti/**`, `app/api/lti/**`, the
Finish page's hand-in box (`app/[code]/_quiz/hand-in.tsx`), receipts in
`submitAnswer` (`lib/quiz-actions.ts`), the code's Moodle switch, or the `api/lti`
and `lti/pick` entries of `proxy.ts`. The teacher guide's chapters "Handing in quiz
results to Moodle" and "Connecting Novedu to Moodle" describe it for teachers.

These must hold; each is explained in its section below:

- `moodleAvailable()` is the one availability check, and without a connection the
  LTI routes other than the key set answer `404` (Availability).
- The LTI routes verify signed messages and never read or create a Novedu session.
  Moodle never signs anyone in (Public surface).
- Accounts are linked only on the student's explicit confirmation (Linking accounts).
- Links and hand-in targets are the fourth sanctioned user↔code link, written only
  on the student's own choice, with no teacher reader (Stored data).
- The server counts a hand-in from signed receipts, never from numbers the browser
  sends (Receipts and the hand-in).

## Availability

The feature is **available** only when the key loads and all three connection
values are set. `moodleAvailable()` (`lib/moodle-config.ts`) is the one check every
Moodle path asks; its header has the rules for partial configuration and a bad key.

| Variable | What |
|---|---|
| `MOODLE_LTI_PRIVATE_KEY` | Novedu's RSA private key (PKCS#8 PEM). A secret; on a stage it comes from Key Vault (`docs/azure-runtime-env.md`). |
| `MOODLE_LTI_ISSUER` | Moodle's Plattform-ID. Moodle's endpoints are derived from it. |
| `MOODLE_LTI_CLIENT_ID` | The Client-ID Moodle shows for the registration. |
| `MOODLE_LTI_DEPLOYMENT_ID` | The Deployment-ID Moodle shows. |

The key alone serves the public key set, because Moodle's admin registers Novedu
before Moodle's three values exist.

Not available: `/api/lti/login`, `/api/lti/launch` and `POST /api/lti/pick` answer
`404`, the code form shows no Moodle checkbox, no receipt is minted, the Finish page
shows no box and the hand-in action refuses. A code's stored switch stays as it is,
so a connection that returns restores everything. `compose.yaml` passes the four
variables through, empty by default, so the demo setup runs without Moodle.

Changing the key means replacing the secret and restarting. Moodle fetches the key
set when Novedu asks for a token, so a registration with the key set URL follows by
itself; a registration with a pasted key needs the new public key pasted.

## Public surface

These routes take **no Novedu session** and never create one (proxy exclusions
`api/lti(?:/|$)` and `lti/pick(?:/|$)`). Launch and pick verify Moodle's signed message
or one of Novedu's own short-lived signed tokens; login only accepts the configured
issuer (and the configured client id, when Moodle sends one), and the key set is public.

| Route | Caller |
|---|---|
| `GET /api/lti/jwks` | Moodle's server, for Novedu's public key. |
| `GET`/`POST /api/lti/login` | The browser, sent by Moodle to start a launch. |
| `POST /api/lti/launch` | The browser, sent by Moodle (the Tool URL and redirect URI). |
| `GET /lti/pick` | The teacher's browser, inside Moodle's activity dialog. |
| `POST /api/lti/pick` | The picker's form; answers Moodle with the signed deep-linking response. |

**Moodle never signs anyone in.** Novedu sign-in stays mandatory and unchanged; the
student signs in the usual way, and the two accounts meet only through the
confirmation below.

The three `POST` routes check availability before they read anything, then read
the form body through `readBoundedUrlEncoded` (`lib/bounded-form.ts`) under
`LTI_MAX_BODY_BYTES` (`lib/moodle-http.ts`); a larger body is a `413`. Moodle's
messages are a few kilobytes, and these routes are open to anyone, so nothing they
have not verified may cost more than that.

There is no state table and no state cookie: Moodle's launch is a cross-site POST,
which a `SameSite=Lax` cookie does not survive, so the login `state` is itself a
signed, expiring token (`lib/moodle-launch.ts`).

## The launch

`POST /api/lti/launch` verifies Moodle's `id_token` (`readLaunch`) and then branches.
A deep-linking request goes to the picker. A resource-link launch that cannot lead
to a hand-in (code unknown or switched off, launcher not a learner, no grade
column) just opens `/<code>`, or `/` when the launch names no code, and stores nothing; otherwise it sets the arrival
cookie and sends the browser to `/lti/arrive`. A teacher who opens the activity
therefore lands on the quiz.

## Linking accounts

Nothing about the arrival travels in the address: a launch reference there would be
a bearer reference. It travels in the signed `novedu-lti-arrival` cookie, scoped to
`/lti` and valid for 15 minutes.

`/lti/arrive` (gated like any page; without a session the proxy sends the student
through sign-in and back) checks the cookie and both directions of the link
(`checkArrival` in `lib/moodle-arrival.ts`, `decideArrival` in
`lib/moodle-launch.ts`). The table also covers the outcomes of the confirmation page:

| Decision | Outcome |
|---|---|
| this Novedu account linked to this Moodle account | store the hand-in target, clear the cookie, `/<code>` |
| no link on either side, a name in the cookie | `/lti/link`, the cookie stays |
| the student answers "That's not me" on `/lti/link` (`declineMoodleLink`) | clear, nothing stored, `/lti/done?state=declined` |
| the Moodle account linked to another Novedu account | clear, `/lti/done?state=mismatch-moodle` |
| this Novedu account linked to another Moodle account | clear, `/lti/done?state=mismatch-novedu` |
| no name (Moodle shares none) | clear, `/lti/done?state=no-name` |
| no valid cookie, or the feature not available | clear, `/lti/done?state=expired` |
| the link state could not be read or stored | clear, `/lti/done?state=unavailable` |
| the code deleted or its switch off since the launch | clear, `/<code>`, nothing stored |

`/lti/link` shows both accounts and the course. Its two buttons
(`confirmMoodleLink`, `declineMoodleLink` in `lib/moodle-actions.ts`) read the
**cookie again**, re-run the decision (including the code row) and act on the
session user only. "Yes" sends only a fingerprint of the cookie the page showed
(`arrivalFingerprint`), so a cookie replaced by another launch meanwhile is shown
again instead of being linked unseen. A unique-key clash while linking is decided
again from what is stored: a double submit lands on the quiz, a race on the
fitting refusal. `/lti/done` carries only a state from a fixed list and the
pattern-checked code, nothing personal.

Accepted gap: on a shared computer, a cookie left by someone who never signed in to
Novedu can meet the next person on `/lti/link` within 15 minutes. That person sees
the Moodle name and would have to confirm to do harm.

## Stored data

`novedu_moodle_links` (one Moodle account per Novedu user per Moodle, and the
reverse) and `novedu_moodle_targets` (where a student's hand-in of a code goes: the
activity they last arrived from) are described in `lib/db/schema.ts`. The per-code
switch is `novedu_codes.moodle_enabled`.

- This is the **fourth sanctioned user↔code link** (after reports, coding keys and
  saved quiz results). It is written only after the student confirmed on
  `/lti/link`. `lib/moodle-store.ts` is the only access and has **no teacher
  reader**: Moodle's gradebook already shows the teacher the result, and a reader
  here would tie students to a code that may be anonymous. Its importers are fixed
  by `tests/unit/store-isolation.unit.test.ts`.
- Every statement filters by the configured issuer, so Moodles sharing one database
  never see each other's rows. Changing the connection deletes nothing; the old
  Moodle's rows are simply never read.
- The code delete (`deleteCodesAndData`, `lib/code-stats-store.ts`) drops the code's
  targets; unlink (Settings, "Moodle account") drops the user's link and all their
  targets. Nothing is sent to Moodle, so grades already there stay.
- Never stored: the Moodle name and username (only in the cookie and on the
  confirmation page), a score, a course or activity title.

## Receipts and the hand-in

The runner's own counts for the personal statistics are unchanged; the Moodle
hand-in counts on the server. Without the `moodle` prop (`app/[code]/render-quiz.tsx`
passes it only where a hand-in is possible) every request and the page are exactly
as without Moodle.

- `submitAnswer` mints a **receipt** per graded answer on a switched-on code while the
  feature is available:
  HMAC-SHA256 over `(code, userId, attemptId, slot, questionId, verdict)` with its
  own key label (`lib/moodle-receipt.ts`, pure, kept real in tests). A student
  cannot invent numbers or reuse another user's, code's or attempt's receipts.
- `handInToMoodle` (`lib/moodle-actions.ts`) refuses the whole call on any bad
  receipt and never clamps. Its `retry` flag is set only where "Try again" can help
  (Moodle unreachable, the activity gone in Moodle).
- Moodle receives a score and a count comment (`lib/moodle-score.ts`, shared with
  the box so it shows exactly what is sent), never a school grade or a pass/fail
  flag.
- A student can answer a slot again and keep the better receipt. With unlimited
  retakes that is accepted.

`lib/moodle-ags.ts` holds the token and score calls to Moodle.

## The picker

`/lti/pick` takes what the start page's code field takes. `POST /api/lti/pick`
accepts a code that exists, is a quiz and has the switch on (its window does not
matter) and answers Moodle with one resource link carrying the code. A wrong code
goes back to the picker with a fixed error key (`app/lti/pick/pick-errors.ts`); the
picker reveals nothing about a code but its note.

## The switch on codes

The code form shows the switch for a quiz while the feature is available
(`docs/codes.md`); the API, the CLI (`codes create --moodle`) and the registry
(`docs/registry.md`) set it too, whether or not a connection exists. Switching it
off hides the box, makes a launch just open the quiz and refuses a hand-in under
way. Targets are kept, so switching it on again restores the box.

## Settings

The Settings page's "Moodle connection" section (`app/settings/moodle-connection.tsx`,
effective teachers, read-only) hands Moodle's admin Novedu's addresses and public key
and says whether the connection is complete. "Moodle account"
(`app/settings/moodle-account.tsx`) appears while the user has a link and unlinks it.

## Telemetry

Content-free events only (`moodle.launch`, `moodle.link`, `moodle.handin`,
`moodle.pick`), each with an outcome code. Never a Moodle user id, name, username,
code-and-user pair, token or URL with a query.

## Testing

A fake platform signs launches for the automated tests (`docs/testing.md`). The
check against a real local Moodle is the `novedu-moodle-test` skill.
