# Start page, achievements, saved quiz results & Settings

The start page (`/`) is every signed-in user's home, chosen by **effective** role
(`effectiveTeacherForSession`, `docs/auth.md`):

- **Students**, and a teacher in view-as-student mode (built from that teacher's
  own usage): the code field, Recently used and My Media, then the user's own progress (XP,
  weekly streak, calendar, medals and retake nudges, badges).
- **Teachers**: a dashboard over the codes they created, with their own badges
  (Teacher dashboard).

These must hold; each is explained in its section below:

- Progress is served **only** to the session user, about themselves: no teacher
  view, no comparison, no leaderboard (Facts).
- The teacher dashboard covers only the teacher's own codes and rows and returns
  counts and dates, never a student id or name (Teacher dashboard).
- Saved quiz results are written only on the student's explicit choice, under a
  `(user, code)` advisory lock, and have no teacher reader (Saving a quiz result).
- `lib/achievements/catalog.ts` is server-only; a hidden badge reaches page data
  only once earned. Achievement ids never contain a code (Catalog and rules).
- A failed fact group is never read as zero, and new grants are stored before the
  load returns (Evaluation flow).

## Where things live

- `lib/achievements/*`: pure rules (time cuts, derived facts, quiz scores, the
  catalog, XP, evaluation, the teacher rules). Each file's header says what it
  owns.
- `lib/student-facts-store.ts`, `lib/teacher-facts-store.ts`: the fact groups.
  They never throw, and a table another store owns is read through that store
  (`lib/coding-key-store.ts`, `lib/quiz-result-store.ts`, `lib/report-store.ts`,
  `lib/user-chat-store.ts`, `lib/writing-store.ts`, `lib/file-store.ts`); the usage
  buckets, `novedu_codes` and Mastra's threads and messages are queried directly.
- `lib/achievement-store.ts`: the only access to `novedu_achievements`.
  `lib/quiz-result-store.ts`: the only access to `novedu_quiz_results`.
  `lib/user-settings-store.ts`: the only access to `novedu_user_settings`.
- `lib/home-data.ts`: load, evaluate, insert new grants, build the view model.
  `lib/home-cache.ts`: the per-user cache.
- UI: `app/page.tsx` + `app/_home/**`, `app/[code]/_quiz/save-result.tsx`,
  `app/settings/**`. Visual design: `DESIGN.md`.

## Time rules

Usage buckets are UTC hours (`docs/usage-metering.md`); every day, week and hour on
the page is a **Vienna-local** cut of them (`HOME_TIME_ZONE`,
`lib/achievements/time.ts`).

- **Active hour**: a `novedu_usage_by_user` bucket where messages + quiz answers +
  writing saves + coding requests > 0. Token-only buckets do not count. On the
  autumn clock change the two buckets sharing local 02:00 are two active hours; the
  missing spring hour has no bucket.
- **Coding hours of a day** are distinct local hours, so the two autumn 02:00
  buckets count as one there.
- **Streaks**: the shown streak ends at the current week, or at last week while this
  week has no active day yet. Streak badges come
  from the longest run in the whole history, so a break never takes one away.
- **Day distance** is the difference of local calendar dates, not elapsed hours.
  Every "≥ n days" rule uses it.
- **School hours**: Monday to Friday, whole local hours between
  `SCHOOL_DAY_START` and `SCHOOL_DAY_END` (`isSchoolHour`). School holidays are not
  known and count like any weekday. The teacher usage SQL repeats this cut with the
  same constants; keep the two in sync (a `@live-db` spec checks them across both
  clock changes).

## Quiz scores, medals and nudges

`lib/achievements/quiz.ts` owns the rules.

- A score is `(correct + 0.5 × partial) / total`; unanswered counts as wrong.
  Scores are compared as exact fractions, never rounded percentages. The page
  shows whole percent rounded **down**, so 100 % always means gold (every slot
  correct).
- A quiz's medal comes from its best saved attempt. "Best" is the highest score,
  ties to the newest attempt, which is the same row the store's prune keeps.
- A refresh nudge appears for a saved quiz whose last attempt is some days old and
  either below gold or much older, and only while its code is open now.

## Catalog and rules

`lib/achievements/catalog.ts` holds both audiences' entries. An entry's
`evaluate(facts)` returns either the local date its evidence was **first**
complete, or its progress toward a target.

- Every rule is a **lifetime** predicate. A stored grant stays earned whatever the
  facts say later; facts that no longer hold (a deleted code, a reopened report,
  deleted quiz results) never take back a badge.
- Ids are generic catalog keys (`weekly-streak-4`; a ladder is `<ladder>-<n>`),
  never containing a code, so `novedu_achievements` can never become a user↔code
  link.
- The catalog is imported only by server modules (guard-tested in
  `lib/achievements/catalog.unit.test.ts`). Hidden (secret) entries reach the page
  data only once earned, so an unearned secret badge is never in Almost there,
  the Badges section, or anything sent to the browser.
- No student achievement rewards a time of day or a chat-message count. (The teacher
  badge Homework Hit does look at the time: it counts a code's use outside school hours.)
- The Quiz-mastery rules read only the retained rows, and "consecutive" is
  evaluated inside the newest-50 run, so the extra best row kept beyond it is
  never paired across the gap.
- Almost there lists only the next unearned tier of each ladder, since a higher
  tier cannot be earned first.
- XP (students only) is computed on every load and never stored
  (`lib/achievements/xp.ts`). It only grows, because active days and grants are
  never deleted. Teacher badges carry no XP and none is hidden.

## Evaluation flow

The same for both audiences, each over its own catalog (`settleGrants` in
`lib/home-data.ts`). Both share `novedu_achievements`: the two catalogs' ids never
collide (guard-tested), and each page evaluates only its own.

- A rule runs only when every fact group in its `needs` loaded. **A failed group
  is never read as zero**; a stored grant still shows.
- New grants are inserted **before the load returns** (a concurrent tab's rows are
  re-read), so the page renders only durable state. If the insert fails, the
  grant-dependent sections are unavailable for that load.
- `markAchievementsSeen` (`lib/achievement-actions.ts`) clears the "new" marker by
  setting `seen_at` only on the **session user's** own rows.

## Facts

The student's fact groups (`lib/student-facts-store.ts`): usage, coding keys,
saved quiz results, resolved reports, plus the grants. Each group is one statement
keyed by the session user id and fails independently.

- Each store hands back only what the page needs. Keys and reports return dates
  only, no code and no content.
- The quiz group's "open now" uses the same window rule as `checkCode`.
- Coding activity is read from `coding_requests`, which the coding proxy counts
  per metered response (`docs/usage-metering.md`).
- The student facts never read `novedu_user_chats`, `novedu_recent_codes` or any
  other user's rows. Recently used comes from `lib/recent-code-store.ts` and never
  depends on the engine.

## Teacher dashboard

Everything covers the codes with `created_by` = the session user, over the last 30
Vienna-local days. A teacher's own test runs count in their codes' usage; the data
cannot tell them apart.

What the page shows (`buildTeacherHome`, sections in `app/_home/`):

- **Youth protection warning**: above the greeting, only while the check is off or
  broken (`docs/youth-protection.md`).
- **Needs you**: three counters, each listing its codes. *Closing soon* (open now,
  window ends within a few days), *Open reports* (unresolved reports on own
  codes), *Never used* (created more than a week ago, open now, no usage row
  ever).
- **Last 30 days**: six KPIs: Live codes (open now, the `checkCode` window rule),
  Identified students, Conversations, Quiz answers, Input tokens, Output tokens.
- **Top activities**: the most-used codes by interactions in the window, with
  each one's share of interactions outside school hours.
- **Badges**: the teacher families (Teacher achievements below), shown with the
  student page's Badges section and new-badges strip.

The facts (`loadTeacherFacts`, `lib/teacher-facts-store.ts`) are six statements
in parallel (codes, usage, conversations, identified students, reports, files),
each failing alone; the grants are the seventh.

- A counter or KPI whose group failed says so ("Unavailable"); it is never shown
  as empty or 0.
- "Never used" means no usage row at all: the usage statement returns a row for
  every code that was ever used.
- **Identified students** counts only codes whose frozen `anonymous` flag is
  false (per-user chats, saved texts) plus the key holders of coding codes (a key
  proves the activity was opened, not used). The teacher's own id is excluded.
  Only counts and first-seen dates leave the statement.
- Reports resolved by the teacher count on any code, since every teacher can
  review every code's reports.
- No file name or content leaves the files statement.
- The teacher facts never read students' saved quiz results (that store has no
  teacher reader at all) and never return a student id or name.

### Teacher achievements

`TEACHER_CATALOG` (Reach and Authoring families; thresholds in
`lib/achievements/teacher.ts`). Every rule reads the teacher's own codes and rows
and is dated to the local day its evidence was first complete. Per-activity
rules (students, interactions, weeks, Homework Hit) look at ONE activity at a
time, never a sum across activities.

## Page and loading

Each data section is an async server component behind its own `<Suspense>`, so
sections degrade independently: a section whose group failed shows a "could not be
loaded" note, never zeros. A badge whose group failed is left out unless already
stored.

The student **My Media** card always links to the personal library through
**View all**, even with no ready audio. It shows at most five ready recordings
by completion time, newest first. Its separate per-owner home cache holds
metadata only and is invalidated on publication and deletion (`docs/student-media.md`).

## Load protection

A student refreshing in a loop must not load the database.

- **Per-user cache** (`lib/home-cache.ts`, whose header has the single-flight and
  invalidation rules): a completed result is reused for a short TTL per
  `(userId, audience)` key (`<id>:student`, `<id>:teacher`). In-process memory is
  correct because a stage runs at most one replica (`docs/azure-runtime-env.md`).
- **Fixed statement count**: four student groups plus grants, six teacher groups
  plus grants. It never grows with the number of codes.
- **Cheap by shape**: every statement reads the user's or teacher's rows through
  an index on that column; each index's schema comment names the statement it
  serves. Query plans are not under test.
- **Not cached**: a load with any failed group, or a failed grant insert.
- **Invalidation**: `markAchievementsSeen`, `saveQuizResult`, `updateUserSettings`
  and `deleteMyQuizResults` drop the user's keys, and so do the acting teacher's
  code writes (`createCodeAction`, `updateCodeAction`,
  `deleteSelectedCodesAction`) and report writes (mark resolved, reopen, delete).
  Everything else (another teacher's edit, a code created through the API or
  `codes sync`) is stale for at most the TTL. Keep this list current when a new
  write changes progress.
- **Browser**: those writes also call `revalidatePath("/")`, so Back/Forward never
  restores a stale start page from the router cache. `markAchievementsSeen` does
  not, because it would re-render the page being viewed.
- React `cache()` shares one load between the sections of a request.

## Saving a quiz result

Quiz grading itself persists nothing. Only on the student's explicit choice does
the Finish page store the attempt's **counts**, never an answer, in
`novedu_quiz_results`, a sanctioned user↔code link (`docs/codes.md`).

- **Finish page** (`app/[code]/_quiz/save-result.tsx`): with the setting off it
  asks, offering **No** (nothing stored), **This time** (one row) and **Always**
  (the row plus the setting on). With the setting on it saves at once and says so.
  An attempt with nothing answered is never saved. The attempt's uuid is minted
  in the browser when the attempt starts.
- **`saveQuizResult`** (`lib/quiz-actions.ts`) re-runs the full quiz verification
  on every call and rejects invalid counts, never clamps them. In `automatic`
  mode it re-reads the setting inside the transaction and writes only while it is
  on. It returns nothing about the quiz.
- **Lock order**: `pg_advisory_xact_lock` on `(user, code)`, then the code row
  `FOR SHARE` (gone means nothing is written), then insert and prune (keep the
  newest 50 plus the best one). `deleteCodesAndData` (`lib/code-stats-store.ts`)
  locks its code rows `FOR UPDATE` before deleting their dependent rows, so a save
  never lands after its code's delete. `updateUserSettings` and
  `deleteMyQuizResults` take the settings row lock, so they serialize with
  automatic saves.
- **Trust**: the counts come from the browser, so a student can forge their own
  result. Accepted: only they see it, and the XP it reaches is bounded.
- **No teacher surface, by construction**: the store's functions are keyed by the
  session user id (plus `deleteResultsForCode`, which returns nothing).
  `tests/unit/store-isolation.unit.test.ts` fixes the store's importers and fails
  if any other module under `lib/` or `app/` names the table.
- The Moodle hand-in (`docs/moodle.md`) is a separate box on the Finish page and
  never touches saved results.

## Settings page

`/settings`, for every signed-in user in either role. Per-user preferences are
columns of `novedu_user_settings`, a table of its own because `novedu_user`
belongs to better-auth; a missing row means every default. The page and its
actions (`lib/user-settings-actions.ts`) act only on the session user's own row:
no teacher gate, no bearer route. `updateUserSettings` rejects unknown fields.

- **Appearance** is a preference of the **device**, not the account: the cookie
  `novedu-theme`, with no database row and no user id (`docs/styling.md`, "Theme").
- **Chat**: "New chat (preview)" (`new_chat`) puts the tutor on Novedu's own chat
  instead of the CopilotKit one, from the next tutor page load (`docs/chat.md`).
- **Quiz results**: the save switch (the Finish page's "Always") and deleting
  one's saved results. Deleting results never revokes an earned badge.
- The Moodle account and Moodle connection sections are in `docs/moodle.md`.

## Error handling

The stores return `undefined` (or `false`) on a database error and never throw,
except `deleteResultsForCode` (`lib/quiz-result-store.ts`) and the
`…InTransaction` helpers of `lib/user-settings-store.ts`, which let their error
propagate so the surrounding transaction rolls back. They never pass the raw error
on, since it embeds the SQL parameters; `lib/store-failure.ts` records a fixed
message plus the SQLSTATE.

## Testing

The Finish page's choices need a graded answer, i.e. an LLM, so they are covered
by component tests (`app/[code]/_quiz/save-result.browser.test.tsx`), not e2e.
