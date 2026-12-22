# Reports

A student who hits exceptional behaviour, good or bad, in an AI interaction flags it
to a teacher: they pick one of four **reactions** (`good`, `omg`, `bad`, `holysh`,
the urgent tier; `REPORT_REACTIONS` in the client-safe `lib/report-types.ts`) and may
add a description. Teachers triage the reports in the global `/reports` inbox, where
they mark them resolved, reopen them or delete them. Two surfaces produce these reports:
the three chat surfaces (tutor chat, quiz discussion, writing feedback chat) and each
graded quiz answer. The coding module has no in-app AI answer to flag.

A student can also report a **technical problem**: Novedu itself is not working. It
lands in the same inbox, with how long the problem has lasted (`PROBLEM_DURATIONS`)
instead of a reaction (Technical problems).

Read this before touching `lib/report-types.ts`, `lib/report-store.ts`,
`lib/report-actions.ts`, `lib/report-mail.ts`, `lib/quiz-verify.ts`, `components/report-form.tsx`,
`components/problem-button.tsx`, `components/report-button.tsx` and its four mounts (`app/_tutor/tutor-chat.tsx`,
`app/[code]/_quiz/quiz-discussion.tsx`, `app/[code]/_writing/writing-chat.tsx`,
`app/[code]/_quiz/quiz-runner.tsx`), the inbox (`app/reports/**`), or the bearer routes (`app/api/reports/**`).

These must hold; each is explained below:

- A report always stores the reporter, even under an anonymous code, and only the
  reporter's own identity is ever surfaced (Always attributed).
- The reporter's user id comes from the session, never from input (Submitting).
- `lib/quiz-verify.ts` never gains `"use server"` (Submitting).
- Report telemetry is content-free (Submitting).
- A technical problem can be reported whenever the code is valid, also when the
  activity's YAML does not load (Technical problems).
- The mail to the teacher carries neither the student's name nor anything they wrote,
  and no report depends on it (Mail to the teacher).
- The bearer channel can list, show and resolve, nothing else (Bearer channel).

## Always attributed

A report is **always attributed to the reporting student**: the reporter's user id is
stored on the row even under an anonymous code. This is a deliberate,
student-initiated waiver of anonymity, not a leak. The report form
(`components/report-form.tsx`, shared by both buttons) carries a
mandatory, prominent notice that the student's name and what is reported
go to the teacher, and a report is created only by
that explicit action, never implicitly.

`novedu_reports` is therefore one of the four sanctioned exceptions to "`novedu_user_chats`
is the only user↔chat link" (`docs/codes.md`). What keeps it honest: every read in
`lib/report-store.ts` surfaces **only the reporter's own** identity. It joins
`novedu_user` (reporter name) and `novedu_codes` (note, creator) by value, but
**never joins `novedu_user_chats`** or any path that would reveal a different student
behind a reported thread. The anonymity promise holds for everyone but the reporter.

## Data model

`novedu_reports` (`lib/db/schema.ts`) is **one table with a `kind` discriminator**
(`chat` | `quiz-answer` | `problem`), not one per kind. The inbox is one merged, filterable,
bulk-resolvable list, so the discriminator costs only some nullable columns,
the same trade `novedu_codes.module` makes. `resolved_at` is the single source of
truth for resolution (resolved ⇔ not null).

Relationships are by value, with **no foreign keys** (`docs/database.md`). A report
would outlive its deleted code, so `deleteCodeRows` (`lib/code-stats-store.ts`) drops
the code's reports inside the same transaction that deletes the code. That explicit
drop is the only cleanup for reports on AI answers: they persist until a teacher
deletes them. Technical problems also expire (below).

## Submitting

The submit actions live in `lib/report-actions.ts`. The reporter's user id comes
from the **session, never from input**, and the code is re-checked with `checkCode`,
so an expired code blocks reporting mid-session. A per-student soft cap per target
(`MAX_REPORTS_PER_TARGET`) keeps one student from flooding the inbox; if counting
fails, the action declines rather than filing an uncounted row.

**Chat reports** prove ownership of the thread with the stateless HMAC thread token
(`verifyThreadToken`, `docs/codes.md`). They store only a pointer, no snapshot: the
transcript is re-readable server-side at `/codes/<code>/c/<threadId>`. A report may
point at a thread with zero messages, so no LLM call is needed to file or verify one.

**Quiz-answer reports** must carry their own snapshot, because quiz grading persists
nothing. The snapshot mixes trusted and client-sent data, the same accepted trade
`startDiscussion` makes, since nothing server-side exists to check a graded turn
against:

- the question text is the **server's** copy, loaded by `verifyAndLoadQuestion`, so it
  is immune to tampering and to later YAML edits;
- the answer and feedback are the student's own graded turn, client-sent and
  size-bounded;
- the verdict must be `correct`, `partial` or `incorrect`; anything else is rejected,
  never coerced;
- `had_images` only flags that the answer carried photos; the photos are **never**
  stored.

### Technical problems

`components/problem-button.tsx` is on every module's student page, coding included, and
on the "cannot be opened" notices, where Novedu runs and the code is valid but the
YAML does not load. `submitProblemReport` therefore needs only the session and
`checkCode`: it touches no thread and must never load the activity. Nothing can be
reported while Novedu or its database is down.

- The button is named "Technical problem", not "Report", so that students do not
  confuse it with the reactions to an AI answer.
- The soft cap counts per code and student within 24 hours, because the code is the
  only target and a later outage is a new problem.
- **30 days** (`PROBLEM_RETENTION_DAYS`), resolved or not. Each new problem report
  first deletes the expired ones of all codes, so no job is needed, and every read
  that shows or counts open reports leaves expired rows out until then.

### Why `lib/quiz-verify.ts` exists (the `"use server"` hazard)

`verifyAndLoadQuestion` is shared by grading (`lib/quiz-actions.ts`) and quiz reports,
both `"use server"` modules. Exported from a `"use server"` module, it would mint a
public server-action endpoint returning the loaded `Quiz`, which carries the
server-only `evaluation` prompts (they may embed the expected answer). So it lives in
`lib/quiz-verify.ts`, server-only but **without** the directive, on top of the shared
student gate `lib/activity-gate.ts` (likewise directive-free). **Neither file may ever
gain `"use server"`**; `lib/quiz-actions.unit.test.ts` guards both.

**Telemetry.** All three actions emit `report.submitted` with metadata only (kind,
reaction or duration, code). It never carries the description, the snapshot or any student
content (`docs/telemetry.md`).

## Mail to the teacher

A stored report mails the teacher who created the code (`lib/report-mail.ts`, sent
through `lib/mail.ts`; settings in `docs/azure-runtime-env.md`, "Mail"). The inbox stays
the reliable place: a mail can fail or land in Junk, and nothing sends it again.

- **One mail, then quiet.** A report sends a mail only if the code had no other report of
  the same sort in the hour before it, by any student and resolved or not. A class that
  reports an outage for a whole lesson causes one mail. This needs no state besides
  the reports themselves.
- **Two sorts:** technical problems, and reports on AI answers (chat and quiz answer
  together), so that a "good" reaction does not hide an outage.
- **The check runs before the insert.** Two reports in the same instant can then cause two
  mails, which is accepted. Checked after the insert, they could cause none.
- **Content:** the code's note, module and code, the reaction or duration, the time and a
  link to `/reports`. Never the student's name, description or answer: a mail leaves
  Novedu and cannot be deleted with the report.
- **Best effort:** the mail goes out in `after()`, so the student does not wait, and a
  failure is recorded without the address. Placeholder addresses (`….invalid`) get none.

## Teacher inbox: `/reports`

A filtered list like `/codes` and `/files` (`docs/filtered-lists.md`). Its bulk bar
marks the selected reports resolved, reopens them or deletes them. Resolving stamps
only reports that are still open, so a report keeps its first resolver (the Listener
badge, `docs/home.md`); reopening clears both resolution columns. Open `holysh`
reports sort first.

- **Gate:** `isEffectiveTeacher()`. It is **role-gated, not owner-gated**: any
  effective teacher can review any code's reports. A teacher viewing as a student is
  denied.
- **Transcript link:** chat rows link to `/codes/<code>/c/<threadId>?from=reports`.
  `from` is a closed enum: only the literal `reports` switches the back link to
  `/reports`; a caller-supplied URL is never accepted.
- **Detail dialog trust boundary** (`app/reports/report-row-actions.tsx`): the quiz
  question and the feedback render through the sanitized `MarkdownRenderer`; the
  student's answer is untrusted free text and renders as plain text, never as
  Markdown.

There is no per-code report view or link from `/codes/[code]`.

## Bearer channel

Reports are reachable over the bearer channel (`docs/api.md`) so a coding agent
driving `novedu-cli reports` can triage a report, fix the activity YAML and resolve
it. The routes under `app/api/reports/**` are teacher-only; the row shape is
`ReportListRow` in `lib/report-store.ts`.

- **Resolve-only.** The channel lists, shows and resolves, nothing else. Reopen and
  delete stay web-only on purpose: an agent must never destroy a student's report,
  and a wrong resolution is corrected by a human in the inbox. There is no submission
  route; only signed-in students file reports, in the app.
- **`resolved_by` is the token's user id**, through the same `setReportsResolved` the
  inbox uses, so an agent's resolution is attributed to the teacher who ran
  `novedu-cli login`.
- **Per-thread transcript access for any teacher.** A chat report's detail embeds
  that one thread's transcript (`getConversationMessages`). Whole-code transcripts are
  a separate, stricter surface: the conversation export is open only to the code's
  creator and carries no student identity (`docs/api.md`).
