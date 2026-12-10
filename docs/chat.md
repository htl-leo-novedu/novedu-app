# Chat (the CopilotKit surface)

The **live chat** in the browser. Every module's chat (tutor, the writing
assistant, the quiz discussion) is one shared primitive, `ModuleChat`
(`app/module-chat.tsx`), plus that module's own slots. The read-only transcript is a
separate surface. The backend (the `/api/copilotkit` route, the per-module runtime,
token verification, the new-turn-only persistence rule) is in `docs/codes.md`; this
doc covers the runner decorators that route installs, because they shape what the
browser receives.

Much of this surface rests on **undocumented** CopilotKit, AG-UI and Mastra
behaviour. Each such fact is written down below and in the file that relies on it;
"Before a CopilotKit / AG-UI / Mastra bump" lists what to re-check.

These must hold; each is explained in its section below:

- `ModuleChat` is the only live-chat primitive; the transcript is not one (The one
  primitive; The read-only transcript).
- The server-issued `threadId` goes through `CopilotChat`'s `threadId` prop (The
  threadId gotcha).
- `x-code` and `x-thread-token` travel on every runtime request and are re-verified
  on every touch (Runtime headers).
- Reasoning reaches effective teachers only, fails closed, and is never stored
  (Reasoning display).
- Every runner decorator wraps all four `AgentRunner` methods (Before a CopilotKit /
  AG-UI / Mastra bump).
- Every student photo goes through `normalizeStudentImage`; the pick limit and the
  send limit are different (Student photos).
- `MarkdownRenderer` runs without `rehype-raw` (Markdown rendering).

## The one primitive (`ModuleChat`)

`ModuleChat` owns the CopilotKit wiring each module would otherwise duplicate: the
provider pointed at `/api/copilotkit` with the runtime headers, the threadId
decision, the swapped-in markdown renderer, the generation note and the base chat
container. Its props are documented in the file. Consumers are thin shells: none of
them re-implements message rendering, streaming, the input, the provider or the
threadId decision.

- `children` render **inside** the provider and before the chat, so a slot that
  needs the CopilotKit React context (a frontend tool) works there. The primitive
  emits no DOM of its own around them, so a module that needs a layout wraps
  `<ModuleChat>` in its own container (the quiz discussion does).
- `providerKey` is the remount boundary. Changing it discards CopilotKit's
  in-browser message list. Writing keys by code, the quiz discussion by thread, the
  tutor by `code:threadId` (its Start over and resume move the thread half).
- `agentId` must be the module descriptor's `runtime.agentId`. `/info` lists exactly
  those ids, and CopilotKit's client throws for a chat whose agent `/info` does not
  list.

**Adding a module's chat** is one `<ModuleChat …/>` from the module's render
component. Wiring the module into the rest of the app is the "Adding a module"
checklist in `docs/codes.md`.

## The threadId gotcha

The server-issued `threadId` MUST go through `CopilotChat`'s `threadId` prop
(explicit mode), not through `CopilotChatConfigurationProvider` with
`hasExplicitThreadId={false}`. The latter looks equivalent but strands the agent
mid-run on the first send (messages cleared, the chat stuck "running"). The full
explanation sits above the `CopilotChat` element in `app/module-chat.tsx`.

Explicit mode also fires a `connect` on mount, token-checked like a `run`. For a
fresh thread the runtime replays the in-process history (empty); for a resumed tutor
thread the snapshot runner answers with the stored conversation (below). Explicit
mode also suppresses CopilotChat's welcome screen, which is why the tutor overrides
the view's gating flags (`app/_tutor/welcome-view.tsx`).

## Runtime headers

`lib/runtime-headers.ts` names the two headers and builds the object the provider's
`headers` prop expects. `x-code` identifies the activity; `x-thread-token` is the
stateless-HMAC ownership token over `(code, userId, threadId)`. Both go on **every**
runtime request (headers, not the query string: CopilotKit appends sub-paths like
`/info` to the runtime URL) and both are **re-verified server-side on every touch**,
never a bare DB lookup. The token is the only thing isolating one student's thread
from another's (`docs/codes.md`). The route reads the same header names literally,
so these constants are the contract.

## How each module consumes it

**Tutor** (`app/tutor-chat.tsx`) is the only surface that **owns its thread after
mount**. The server props only seed it; the runtime headers, the report target and
the provider key all derive from that state, so Start over, a resume and a reopened
conversation move them together. It passes `labels` and a `chatView` from
`useTutorWelcomeView` (a fragile override of CopilotKit internals, see the bump
checklist), `attachments` when the tutor's `llm.imageInput` is set, and a `frame`
for the board pane when the tutor has the `board` tool (`docs/tutor-board.md`).

**Writing** (`app/[code]/_writing/writing-chat.tsx`) passes two children: the
read-only **`getCurrentText`** frontend tool and a `ReportButton`. The tool takes no
parameters and reads the live editor buffer through a ref, and the `writing` agent
has no write tool, so the assistant is read-only by construction
(`docs/writing.md`).

**Quiz** (`app/[code]/_quiz/quiz-discussion.tsx`) keys the provider by thread (a new
discussion per question) and shows the graded feedback above the chat. The thread
is seeded server-side straight into memory, and CopilotKit's `connect` replays only
its in-process run cache, so the live chat starts visually blank while the model
still recalls the seeded context.

### "Start over" (tutor only)

`app/_tutor/start-over-button.tsx` confirms, then calls `startNewTutorThread`
(`lib/tutor-actions.ts`), which re-runs the full gate (session, `checkCode`, module)
and returns a fresh `(threadId, threadToken)` pair. The new `providerKey` remounts
the provider.

The server round-trip is not optional. The browser cannot mint a token (the HMAC is
keyed off the server-only `AUTH_SECRET`), and clearing the transcript client-side
(`agent.setMessages([])`) would keep the **same** thread, whose `lastMessages`
window the tutor still recalls. It grants nothing new: every page load already
mints a fresh thread.

Consequences:

- the abandoned thread is **not deleted**: the teacher can still read it, and a
  report filed against it still resolves;
- a restart yields a second thread, so a student who chats before and after counts
  as **two interactions** in the code's stats and gets a second `novedu_user_chats`
  row on a non-anonymous code. A restart with nothing sent stays invisible.

### Resuming a conversation (tutor only)

An accidental reload must not throw a student's conversation away. The tab keeps its
current `{ threadId, threadToken }` in `sessionStorage` (`lib/tutor-thread-storage.ts`;
blocked storage turns the feature off). Why that is safe is in `lib/thread-token.ts`;
the server-side rules are in `docs/codes.md`.

**Client.** Storage is browser-only, so `TutorChat` decides after mount: a stored
pair is checked with `resumeTutorThread`, and a refusal or a thrown action falls back
to the server-minted thread. A resumed thread mounts with `restoring`, which the
welcome view passes as the view's `isConnecting` to hold the welcome screen back.
CopilotChat's own `isConnecting` cannot be used: it clears after the provisional
agent's first connect, before the real connect that carries the snapshot. Sign-out
(`components/user-menu.tsx`) clears every stored thread in the form's `onSubmit`,
before the action posts, so the next person on the tab inherits nothing.

**The snapshot runner** (`app/api/copilotkit/history-snapshot-runner.ts`) is an
`AgentRunner` decorator the route puts innermost, for tutor codes only:
`RunErrorReporting(ReasoningStripping(HistorySnapshot(InMemory)))` for students,
`RunErrorReporting(HistorySnapshot(InMemory))` for teachers. It answers `connect`
with `RUN_STARTED · MESSAGES_SNAPSHOT · RUN_FINISHED` built from the stored thread,
followed by the inner connect, filtered. It relies on these library behaviours, none
of them documented API (the file header has the detail):

- the browser wipes the agent's messages on the first connect of a thread, and a
  `MESSAGES_SNAPSHOT` replaces the local list;
- the client verifier wants run framing: `RUN_STARTED` first, only a new run after
  `RUN_FINISHED`, nothing after `RUN_ERROR`;
- `InMemoryAgentRunner` keeps a process-global, LRU-bounded store of past runs and
  replays them on `connect`, and the client APPENDS a replayed
  `TEXT_MESSAGE_CONTENT` to an existing message, so an unfiltered replay doubles the
  text;
- ids line up: a user message keeps its client-minted id in `mastra_messages`, an
  assistant reply streams under its stored id (`<id>-agui-text`, `-agui-text-2`, …
  for text after a tool call), and a tool call names that id as its
  `parentMessageId`;
- the in-memory runner pushes its history into a `ReplaySubject` before `connect`
  returns, which is how the filter tells historic events from live ones;
- the in-memory runner's replay ends with its own thread state as an empty and a full
  `MESSAGES_SNAPSHOT`, built from the message lists the browser sent, so it carries
  a re-sent blocked exchange.

So the filter drops every event of a stored message (text, reasoning, tool calls
parented on it), the runner's own `MESSAGES_SNAPSHOT`s, the reasoning of every
finished run (reasoning is never stored, so the snapshot cannot place it), and turns
a historic `RUN_ERROR` into a `RUN_FINISHED`. A run still in flight (a reload mid-answer) passes, reasoning
included. A refused rule, an empty thread or a database error fall back to the plain
inner connect, never a `RUN_ERROR`. The snapshot carries text only, except a reply's
successful `board` calls, which keep the live stream's shape so the board pane can
rebuild the drawing (`toAguiChatMessages`, `docs/tutor-board.md`).

**The resume rule** (`lib/tutor-history-gate.ts`) accepts a thread whose last stored
message is within the idle limit (60 minutes; the runner adds a grace for the gap
between the action and the connect). Past it, only a thread the student may reopen
anyway (a history-enabled code and their own `novedu_user_chats` row). The connect
is already token-verified, so a hand-crafted client holding an old token gets no more
from `connect` than the actions allow.

Consequences:

- continuing a restored thread is an ordinary run: the client re-sends the
  snapshotted history, `@ag-ui/mastra` drops the re-sent messages by id, and the
  tutor still recalls only its `lastMessages` window while the student sees
  everything;
- a duplicated tab inherits `sessionStorage` and shares the thread; two simultaneous
  sends then hit the in-memory runner's "Thread already running", an ordinary turn
  error;
- a reload mid-answer after more than 60 minutes of silence fails the resume (the
  rule reads the last STORED message), and the in-flight reply lands in the
  abandoned thread;
- `CopilotChat` connects twice per mount (a provisional agent, then the real one), so
  two snapshot reads per mount are expected and harmless;
- restored photos ride the connect stream as the data URLs the student sent.

### Previous conversations (per-user tutors only)

`app/_tutor/previous-conversations-button.tsx` renders only when `TutorChat` gets
`historyEnabled`, which `app/[code]/render-tutor.tsx` sets when BOTH the frozen and
the live `anonymous` flag are false (`docs/codes.md`). The dialog lists the session
user's own threads under the current code (`listTutorThreads`). Picking one calls
`openTutorThread`, and `TutorChat` switches to the returned pair with `restoring`
set; the messages arrive with the remounted chat's `connect`, where the snapshot
runner's ownership branch admits the thread however old it is. Switching mid-answer
behaves like Start over: the provider remounts and the browser drops the stream.

## The read-only transcript

`app/codes/[code]/c/[threadId]/conversation-view.tsx` (`ConversationView`) is the
teacher's transcript, and it is **not** a `ModuleChat`: no agent, no `threadId`, no
runtime headers, no input. It renders stored messages with the same message
components and `MarkdownRenderer`, so it looks like the live chat. Its provider still
needs a `runtimeUrl` and pings `/info` once, which the route serves as auth-only
metadata.

It stays separate on purpose: it has none of the chat slots and would have to defeat
the threadId pinning, so folding it into `ModuleChat` would add branches for a
fundamentally different, agent-less surface.

## Markdown rendering

`ModuleChat` replaces CopilotKit's default Streamdown renderer with
`MarkdownRenderer` (`app/markdown-renderer.tsx`) because Streamdown's math settings
and its sanitize step break KaTeX, and CopilotKit does not expose Streamdown's plugin
config. Dropping the sanitize step is safe only because react-markdown does not parse
raw HTML. The same renderer shows untrusted student Markdown (`docs/writing.md`), so
it runs with **no `rehype-raw`**; keep it that way.

## Reasoning display (teacher-only)

A thinking model's chain of thought shows in the live chat as its own message above
the answer, **for effective teachers only**. A student never receives it: it is not
hidden with CSS, it is never written to their stream.

### The path

The model streams `reasoning_content` (or `reasoning`); `@ai-sdk/openai-compatible`
maps it to reasoning parts (SCCH and OpenRouter, `docs/ai-models.md`); Mastra emits
reasoning chunks; `@ag-ui/mastra` maps them to `REASONING_*` events; the runtime
passes them through; `@ag-ui/client` assembles a message with `role: "reasoning"`;
CopilotKit paints it with its default `CopilotChatReasoningMessage`, a collapsible
block.

There is deliberately no `reasoningMessage` override: the default already renders the
thinking smaller and muted. The cost is that reasoning renders through CopilotKit's
own Streamdown, so math inside a chain of thought is not typeset. That is accepted.

### The gate (server-side, fail-closed)

The decision is made once per request in the runtime route
(`app/api/copilotkit/[[...slug]]/route.ts`), not in React. Unless
`effectiveTeacherForSession` proves an effective teacher, the route wraps its base
runner in `ReasoningStrippingRunner` (`app/api/copilotkit/reasoning-runner.ts`); a
teacher gets the base runner itself, unmodified.

- **Fail-closed.** Any error in the check leaves the stripping runner in place.
- **View-as-student sees a student's stream.** The gate is real teacher AND not
  simulating (`lib/student-mode.ts`, `docs/auth.md`), never `session.user.isTeacher`.
- This is the route's only role-dependent branch, and it changes nothing about
  access: the `checkCode` + `x-thread-token` model is identical for every caller.
- `run` and `connect` are the only two paths into the SSE writer, so the stripper
  filters both. It drops the whole reasoning event family, including names
  `@ag-ui/mastra` does not emit today and the legacy `THINKING_*` names the browser
  still upgrades, and drops each START…END group whole so the browser's
  `verifyEvents` stays happy. It lives beside the route, not in `lib/`, to stay out
  of the CLI-bundled closure (`docs/cli-prompts.md`).

### Reasoning is never persisted

`reasoningStrippingProcessor` (`app/mastra/reasoning-processor.ts`) sits on the
`outputProcessors` of every agent with `memory:` (tutor, quiz discussion, writing);
a new memory-backed agent needs it too. Mastra runs output processors after the
response has streamed and before memory persists it, so this reaches storage only,
and a teacher's live stream is untouched. So no reload, transcript, export or SQL
read can surface a scratchpad. The current turn's reasoning is scrubbed from the
outgoing request separately (`stripAssistantReasoning`, `docs/ai-models.md`), so the
model never gets it back.

### The generation note

CopilotKit hides its loading cursor while the last message is a reasoning message.
With reasoning stripped, the cursor therefore shows for the whole run. `ModuleChat`
replaces it with a muted "Generating…" note through the `messageView.cursor` slot.
That slot is global (every consumer, every provider, models that never think), so its
wording must describe the whole run, not a phase of it.

### What follows from where this sits

- **Whether there is a thinking block is the provider's and model's answer**, not a
  setting here. SCCH's vLLM models and OpenRouter models that return reasoning text
  show one, teacher-only under the same rules. Foundry's gpt-5.x returns no
  reasoning text on Chat Completions (only reasoning tokens in usage), so a Foundry
  activity shows none, even for teachers. `reasoning: none` (or an SCCH
  "Reasoning OFF" model id) shows none either.
- **The read-only transcript shows none**: nothing is stored, and `toAguiMessage`
  (`lib/conversation-collapse.ts`) rebuilds each row from its text parts only.

## Student photos (`lib/image-normalize.ts`)

Every photo a student picks, in the tutor chat and in quiz photo answers, is decoded,
straightened, bounded and re-encoded **in the browser** by `normalizeStudentImage`
before it is inlined into a run. The file header explains why (phone resolution,
EXIF orientation a server-side decoder ignores, HEIC). `lib/answer-images.ts` keeps
the send limits and the server-authoritative `validateAnswerImages`, and stays free
of DOM code because the `"use server"` module `lib/quiz-actions.ts` imports it.

Gotchas:

- **`MAX_RAW_IMAGE_BYTES` and `MAX_IMAGE_BYTES` are different limits.** The first
  bounds what may be PICKED, the second what may be SENT. CopilotKit tests its
  `maxSize` against the ORIGINAL `File`, before `onUpload` runs, so `maxSize` must
  carry the raw ceiling; the send cap is enforced inside the normalizer, on its
  output. Passing the send cap to `maxSize` rejects an ordinary phone photo.
- **The accept string carries dot-extensions** (`IMAGE_ACCEPT_WITH_EXTENSIONS`):
  some file providers hand over an empty `File.type`, which CopilotKit's accept check
  would reject before the normalizer sees the bytes.
- **Pass-through is narrow.** A file goes through untouched only if it is JPEG or
  PNG, within the edge and send caps, with no orientation tag and, for a PNG, no
  possible alpha. A tagged photo that skipped the canvas would arrive sideways, and a
  transparent PNG would arrive black, because the server-side decoder ignores the tag
  and drops alpha without compositing. Everything else is flattened onto white and
  re-encoded, which also strips EXIF, including GPS.

A rejected photo shows `components/image-error-notice.tsx` (both surfaces) with a
copyable, content-free report (`lib/image-report.ts`: no pixels, no filename).
`/image-check` (`app/image-check/`) is the same report as a page, for a photo that
uploads fine but is misread. It is signed-in but not teacher-only (the student runs
it on the phone that caused the problem), it runs the production normalizer with no
overrides, and nothing leaves the browser.

## Failure reporting (`RunErrorReportingRunner`)

A turn that dies inside the agent does so **in-band**: the route has already
answered 200, so a handler-level `try/catch` sees nothing.
`app/api/copilotkit/run-error-runner.ts` watches for a `RUN_ERROR` event and an
errored observable, reports each to `recordError`, and passes every frame through
untouched.

- It wraps **both** runner variants. Wrapping only the student one would leave
  teachers' failures invisible.
- Only the length and the short `code` of a `RUN_ERROR` message are recorded, never
  its text (`docs/telemetry.md`).

The route also rejects a run or connect whose declared `Content-Length` exceeds
`MAX_RUN_BODY_BYTES` with a 413, before reading the body. The browser may pick files
larger than it may send, and this is the only size gate on this path.

## Before a CopilotKit / AG-UI / Mastra bump

Before any `@copilotkit/*`, `@ag-ui/*` or `@mastra/*` bump:

1. **Wrap any new `AgentRunner` method in all three decorators** (reasoning
   stripping, failure reporting, `HistorySnapshotRunner`). Each delegates the four
   abstract methods one by one, so a fifth event-producing method would bypass them
   and leak reasoning to students. `reasoning-runner.unit.test.ts` reads the method
   list off the installed package's type declaration and fails when it changes.
2. **Re-check the tutor welcome view** (`app/_tutor/welcome-view.tsx`): it overrides
   CopilotChat's view gating flags and welcome-screen slot.
3. **Run `npm run test:e2e:live-llm` locally.** CI already runs the reload round-trip
   `e2e/tutor-reload-roundtrip.spec.ts` (the only test of the replay filter in a real
   browser against a warm process) and `e2e/reasoning-visibility.spec.ts` against the
   fake LLM (`docs/testing.md`). The local run adds a real thinking model's reasoning
   stream and the provider smoke tests.

The chat's dark theme rests on CopilotKit's own `.dark` palette; `e2e/settings.spec.ts`
checks that the chat turns dark (`docs/styling.md`, "Theme").

## Tests

Shared chat logic is tested **once**, against `ModuleChat`
(`app/module-chat.browser.test.tsx`); the per-module component tests mock
`@/app/module-chat` and assert only what is unique to the module. The live e2e specs
per module drive the real CopilotKit, which the component layer mocks away; those
that test no specific provider run in CI against the fake LLM (`docs/testing.md`).
