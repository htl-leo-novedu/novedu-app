# Writing

The **writing** activity module: a student writes Markdown in an editor while an AI
assistant gives feedback from a teacher-provided system prompt. The assistant can
**read** the live draft but can **never change it**. The student **saves** the text
server-side, and a teacher **reads** saved texts read-only. Writing plugs into the
generic codes subsystem through the module seams listed in `docs/codes.md`
("Adding a module"); the descriptor is `lib/code-modules/writing.ts`.

These must hold; each is explained in its section below:

- The teacher's `instructions` and the model never reach the browser (Writing YAML).
- Writing defaults to **attributed** (`anonymous: false`); an anonymous activity
  saves no text for the student (Privacy default).
- The assistant is read-only **by construction**, not by prompt (The read-only
  assistant).
- Student Markdown is untrusted and renders only through the sanitized
  `MarkdownRenderer` (Sanitization).
- A code's saved texts are deleted with the code, explicitly, because there are no
  foreign keys (Saved texts).

## Writing YAML

A writing activity is a `novedu_files` row of `kind: "writing"`. Two readers exist on
purpose:

- **Authoring gate**: the strict `WritingYamlSchema` check in
  `lib/writing-validate.ts` blocks an invalid save on `/files`, at code create and in
  `novedu-cli validate`.
- **Runtime read**: the lenient `parseWriting` (`lib/writing-yaml.ts`) never throws.
  A missing essential (`llm.model`, `instructions`) becomes a friendly message the
  student page shows as a notice.

**`instructions` and the model are server-only.** The render component must pass the
activity through `toPublicWriting` before anything goes to the client. It copies only
the whitelisted public fields (`title`, `description`, `placeholder`), so a new
server-only field cannot leak by accident. Nothing else enforces this: a component that
ships the raw `Writing` object leaks the teacher's prompt.

`instructions` may use the shared prompt-fragment markers (`fragment_files:` /
`text_files:`, `docs/prompt-fragments.md`). With neither list declared, `instructions`
is used byte-verbatim and nothing is fetched. A fragment fetch or assembly failure
fails the load closed.

`loadWriting` (`lib/writing-fetch.ts`) is the one loader. The render component, the
`saveWriting` action, the descriptor's `buildRequestContext` and `readAnonymousFlag`
all call it, so they read the same activity the same way. It reads app-hosted YAML
from the database through the shared `appHostedFetcher` (`docs/files.md`), never by a
loopback fetch, and fetches anything else uncached, so YAML edits show immediately.
The resolution itself lives in `lib/writing-resolve.ts` (`resolveWriting`), shared
with the prompt dump and the CLI (`docs/cli-prompts.md`), so a dumped system prompt
is the exact production one.

## Privacy default

Tutor and quiz default `anonymous: true`. **Writing defaults `anonymous: false`**,
because the Save feature and the teacher review need to know whose text it is. This
is the one module that diverges from the app-wide anonymous-by-default stance.

A teacher who wants ephemeral writing sets `anonymous: true`. That **disables
saving**: no Save button, no prefill of a saved text, no unsaved-changes warning, and
no rows in `novedu_writing_submissions`. The editor, the formatted preview and the AI
chat still work.

The `false` default is written in three places that must stay in sync:

- `lib/writing-yaml.ts`: `asBool(root.anonymous, false)` in `parseWriting`. The live
  readers inherit it (`readAnonymousFlag` for runtime attribution, the save action's
  re-read, the render component's prefill decision).
- `lib/writing-validate.ts`: `DEFAULT_ANONYMOUS`. The validator's result is what gets
  frozen onto `novedu_codes.anonymous` at create time.
- `lib/writing-schema.ts`: the `default: false` in the schema metadata, which the
  generated `activities/writings/writing-yaml.schema.json` shows to authors.

When the YAML cannot be read, `readAnonymousFlag` still falls back to the privacy-safe
`anonymous: true` and does not cache that answer, like every other module
(`docs/codes.md`).

## Saved texts

`novedu_writing_submissions` holds **one row per `(code, student)`**, upserted on save.
There is no version history: a save overwrites. Rows exist only for non-anonymous
codes. `lib/writing-store.ts` is the only module that reads or saves them; the one
other access is the code delete, which drops a code's rows (`deleteCodeRows`,
`lib/code-stats-store.ts`).

**Save** (`saveWriting`, `lib/writing-actions.ts`) is the student's only writing
server action:

- The row key is the **session user id**, never a client-supplied value, so a student
  can only ever write their own row.
- The code is re-verified on every save through `verifyStudentActivity`
  (`lib/activity-gate.ts`), so a code outside its window stops accepting saves
  mid-session.
- It **re-reads `anonymous` live from the YAML** and rejects the save when the
  activity is anonymous. This is defense in depth: the client hides the Save button,
  but an anonymous code must never accumulate attributed rows even if a client tries.
- A successful save is counted for usage metering (`docs/usage-metering.md`).

There is **no autosave**. The client warns on leaving with unsaved changes.

**Lifecycle.** Saved texts are not garbage-collected; a row lives until the student
overwrites it or the code is deleted. `novedu_writing_submissions` has no foreign key to
the code (relationships are by value, `docs/database.md`), so `deleteCodeRows` (`lib/code-stats-store.ts`) must drop a
code's submissions explicitly. It does, inside the one code-delete transaction, so
the list's bulk delete, the only delete path, cleans up.

**Teacher dashboard.** `writersOfTeacherStatement` (`lib/writing-store.ts`) feeds the
teacher facts store's count of identified students (`docs/home.md`). The statement yields
`(user_id, code, last save)`; the facts store only counts and dates them, and no text
is read.

## The read-only assistant

The feedback chat (`app/[code]/_writing/writing-chat.tsx`) is the shared `NoveduChat`
(`docs/chat.md`). Every message carries the editor's text at the moment of sending
(`draft` in `lib/chat-request.ts`), saved or not, and the route hands it to the
agent's one tool, `getCurrentText`.

**A draft the assistant reads is stored.** Mastra keeps the tool's result with the
reply in `mastra_messages`, also for an anonymous activity: later turns recall it and
the conversation export contains it (`docs/api.md`). The chat and the teacher's
transcript do not show it. A draft the assistant did not read is not stored.

`getCurrentText` takes **no parameters** and returns that draft plus length statistics
(`lib/writing-stats.ts`), so the assistant can check a prompt's word or length limits.

**The "AI cannot edit the text" guarantee is structural.** The `writing` agent
(`app/mastra/writing-agents.ts`) has no write or edit tool. Its only tool is the
parameter-less `getCurrentText`, and nothing on the server mutates the draft. The
teacher's `instructions` may also say "never rewrite", but the guarantee does not
depend on the prompt. Do not give this agent a tool that writes to the editor.

The agent is configured entirely per request: `buildRequestContext` loads the YAML and
sets the prompt and the effective provider, model and reasoning under
`WRITING_CONTEXT` (`lib/llm-context.ts`). Those keys are distinct from every other
agent's, so a request context built for one agent can never drive another (defense in
depth on top of the chat route's agent gating). Memory is the shared `chatMemory()`
(recent-message window, no semantic recall), scoped to `resourceId` = the code like
every module.

## Student surface

`RenderWriting` (`app/[code]/render-writing.tsx`) ships only the `WritingPublic`
projection to the client and, for an attributed activity, prefills the editor from
the student's saved row. The editor is the same CodeMirror component as `/files`
(`app/files/yaml-editor.tsx`) in Markdown mode.

The side-by-side layout switches at Tailwind's `md` breakpoint (`48rem`). The
`max-md:` / `md:` utilities in `app/[code]/_writing/writing-surface.tsx` and its JS
`SIDE_BY_SIDE_QUERY` media query share that value: **change one, change both**
(`docs/styling.md`).

## Teacher review

The descriptor's `renderDetail` is the `/codes/[code]` body. For an attributed code it
is the savers list (`app/[code]/_writing/writing-review.tsx`): the saved text is the
point and the chat is secondary. An anonymous code has no savers, so it falls back to
the shared `ConversationStats`. The savers list never loads essay bodies; one
student's text loads on the student page `/codes/[code]/s/[userId]`
(`app/codes/[code]/s/[userId]/page.tsx`), which also lists that student's
conversations. A transcript loads only through the teacher-gated
`loadConversationTranscript` action (`lib/code-stats-actions.ts`).

Access is **role-gated, not owner-gated**, like the rest of `/codes/**`: both pages
call `requireTeacherPage()` and the transcript action calls
`requireEffectiveTeacher()`, so any effective teacher may review any code.

## Sanitization

Student-authored Markdown is **untrusted**. It renders in two places: the student's
"read formatted" preview and the teacher's student page. Both go through the shared
`MarkdownRenderer` (`app/markdown-renderer.tsx`): `react-markdown` without
`rehype-raw`. react-markdown does not parse raw HTML and allowlists URL schemes, so a
`<script>` or other raw-HTML payload in a draft does not survive rendering. Keep
student content on this path, and never add `rehype-raw` to a renderer that shows it.

## Testing

The general approach is in `docs/testing.md`. A test that mints a writing code passes
`anonymous: false`; the frozen flag must agree with the attributed sample YAML, or
the teacher review dispatches to conversation stats instead of the savers list.
