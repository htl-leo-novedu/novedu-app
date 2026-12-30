# Chat

The chat of the tutor, the writing assistant and the quiz discussion: Mastra agents
streamed to the browser through the Vercel AI SDK. One route (`POST /api/chat`), one
load path (`lib/chat-history.ts`) and one component (`NoveduChat`, `components/chat/`)
for every module, plus the read-only transcript a teacher sees.

## Rules that must hold

- The `/api/chat` body is validated and never forwarded to `agent.stream()` (The
  route).
- One user message per request; Mastra memory is the only history (The route,
  History).
- The server issues every thread; the browser proves it with the thread token on every
  request (Threads).
- Loaded history goes through the allowlist in `lib/chat-history.ts` (History).
- A stream error reaches the browser as fixed text; its message is reported by length
  and code only (The route).
- Reasoning reaches only a proven effective teacher, fails closed, and is never stored
  (Reasoning).
- The run always finishes on the server; Stop only stops the display (The route).
- Every student photo goes through `normalizeStudentImage` (Student photos).
- `MarkdownRenderer` runs without `rehype-raw` (Markdown rendering).

## Map

- Send: `NoveduChat` → `createChatTransport` (`components/chat/chat-transport.ts`) →
  `POST /api/chat` (`app/api/chat/route.ts`) → activity gate (`lib/activity-gate.ts`,
  `lib/thread-token.ts`) → body rule (`lib/chat-request.ts`) → `handleChatStream()`
  (`@mastra/ai-sdk`) → the module's agent (`codeModules[module].runtime.agentId`).
- Load: a tutor action (`resumeTutorThread` / `openTutorThread` in
  `lib/tutor-actions.ts`) → `loadChatHistory` (`lib/chat-history.ts`) → the
  component's initial messages.
- Transcript: `/codes/[code]/c/[threadId]` → `storedRowsToMessages`
  (`lib/chat-history.ts`) → `ConversationView`.

## The route

`/api/chat` is a cookie-session route (`docs/api.md`). Its gate is the one every
activity request passes: session, `checkCode()` on `x-code`, the `x-thread-token` HMAC
over `(code, userId, threadId)` (`docs/codes.md`). A body over `MAX_RUN_BODY_BYTES`
(`lib/activity-gate.ts`) is a 413. Youth protection screens the message in the agent's
input processor (`docs/youth-protection.md`); usage is metered by the attribution keys
on the request context (`docs/usage-metering.md`).

What the code cannot say:

- **The body is never spread into `params`.** `handleChatStream()` passes every
  `params` field it does not consume to `agent.stream()` as execution options, so a
  forwarded body would let a client replace the system prompt, the memory scope, the
  tool choice or the run id. A client-sent `assistant` message would be stored as a
  tutor reply, and a `file` part with an `http(s)` URL would make the server fetch
  it. The route takes `threadId`, `trigger`, one user message, and the optional fields
  `draft` for writing and `responseStyle` for tutors (`lib/chat-request.ts`). It
  builds `params` from validated message data and server-owned values.
- **Tutor response-style preview.** The transport sends the style chosen for that
  user turn, including on Retry. The route accepts only `direct`, `guided` or
  `visual` on tutor activities. It prepends a fixed label to the first text delta
  after Mastra emits it. The label is live-only and the tutor runs with its
  teacher-authored instructions and tools.
- **No `abortSignal`.** A reload or a closed tab does not stop the run: the UI
  stream reads Mastra's stream on its own, so the reply is stored once and metered.
  Aborting mid-run would store the text before a tool call twice and lose the run's usage.
- **The message id is looked up before the run** (`storedMessagePlace`). The browser
  picks it, and Mastra's store saves by id with an upsert that moves an existing row
  into the saving thread, so an id stored anywhere but as a user message of this
  thread is a 400. The same lookup decides the count: a message stored nowhere yet
  counts once (`recordUserMessage`); a retry re-sends the stored message, Mastra
  answers from its stored copy, and nothing new is counted. The client's `trigger`
  decides neither.
- **No provider metadata on the wire.** The route drops `providerMetadata` from
  every chunk, as the load path drops it from stored rows.
- **`onError` returns fixed text** (`CHAT_FAILURE_TEXT`). A provider error message
  can quote the request; the report carries its length and code only.

## Threads

The server mints every `threadId` and signs it into an `x-thread-token`
(`lib/runtime-headers.ts` names the two headers, `docs/codes.md` has the rule). The
token is the only thing that isolates one student's thread from another's.

**Start over** (tutor) calls `startNewTutorThread`, which re-runs the full gate and
returns a fresh pair. The round-trip is needed: the browser cannot mint a token, and
clearing the messages on the page would keep the thread, whose window the tutor still
recalls. The abandoned thread is not deleted: the teacher can still read it, and a
student who chats before and after counts as two interactions.

**Resume on reload** (tutor). The tab keeps its current pair in `sessionStorage`
(`lib/tutor-thread-storage.ts`; blocked storage turns the feature off, sign-out clears
it). After mount `TutorChat` hands a stored pair to `resumeTutorThread`; a refusal or
a thrown action falls back to the thread the page minted. The rule
(`lib/tutor-history-gate.ts`) accepts a thread whose last stored message is at most
60 minutes old, and past that only one the student may reopen anyway. A thread with
nothing stored resumes as itself, because Mastra stores a question only together with
its reply: a reload during the first reply finds nothing yet, and the reply shows on
the next load. A duplicated tab inherits the pair and shares the thread.

**Previous conversations** (tutor, only when both `anonymous` flags are false,
`docs/codes.md`): `openTutorThread` returns the thread and its messages, however old.

The writing chat and the quiz discussion start a new thread on every load. The
discussion's thread is seeded on the server with the question, the answer and the
verdict (`startDiscussion`); the dialog opens with the same three as visible messages,
built in the browser from what the quiz page already shows. The question is its plain
text, so the words of a listen-only question never reach the student.

## History

Mastra memory is the only history: the browser starts from `loadChatHistory`'s
messages and sends only the new message; there is no connect and no replay.

`toAISdkMessages()` returns stored rows as they are, and they carry what the browser
must not get: an `error` part holding a failed turn's upstream message, `metadata`
with the provider and model id, and the thread and resource ids. So the load keeps
an allowlist of parts (text, image `file` parts with a `data:` URL, `step-start`, an
applied `board` call) and drops metadata. A rejected board call converts to
`output-available` too, so "applied" is judged on the output (`ok: true`), not on
the state. Some stored threads hold the same history several times over;
`collapseReplayedRuns` (`lib/conversation-collapse.ts`) removes the copies after the
conversion.

Who may load which thread is decided by the caller before the load: the tutor's
actions after the token proved the pair (Threads), the transcript by its teacher gate.

## The component

`NoveduChat` (`components/chat/novedu-chat.tsx`) wraps `useChat`. Its seams:

- `transport`: replaces the default transport. The writing chat passes one that adds
  the current draft; the component tests stream scripted UI message chunks.
- `welcome`: shown while there are no messages; it can fill the input.
- `toolRenderers`: per tool name, how its parts render; a tool without one shows
  nothing. The tutor's board plugs in here and through `frame`, which wraps the chat
  with chrome that reads the messages (`docs/tutor-board.md`).
- `initialMessages`: the loaded history. The parent keys the component by thread, so
  another thread is a fresh mount.

A module shell stays thin: `app/_tutor/tutor-chat.tsx` (thread state, resume, Start
over, previous conversations, board, report target),
`app/[code]/_writing/writing-chat.tsx` (the draft) and
`app/[code]/_quiz/quiz-discussion.tsx` (the opening messages).

The teacher's transcript (`app/codes/[code]/c/[threadId]/conversation-view.tsx`)
renders stored messages with the same `ChatMessage`, without a transport, an input or
an agent.

## Adding a module's chat

- The agent has `memory:` with `youthProtectionProcessor` in its `inputProcessors`
  and `reasoningStrippingProcessor` in its `outputProcessors`, and is registered in
  `app/mastra/index.ts`.
- It is the module descriptor's `runtime.agentId`, the only agent the route serves
  for that module.
- Each of its tools has a renderer, or shows nothing.
- What a tool needs from the page travels with the message, not through a client tool:
  the writing chat sends the editor's text as `draft` (bounded only by the body cap),
  and the route puts it on the request context for `getCurrentText`
  (`docs/writing.md`). A client tool would need a second request per call and a rule
  that lets a tool result in as an assistant message.

## Reasoning

A thinking model's chain of thought shows as a collapsed block above the answer, for
effective teachers only. A student never receives it: it is never written to their
stream.

- **The gate** is decided once per request on the server: `effectiveTeacherForSession()`
  (`lib/student-mode.ts`) must prove an effective teacher. Any error counts as a
  student (fail closed), and view-as-student gets a student's stream. It is the
  route's only role-dependent choice (`handleChatStream`'s `sendReasoning`) and
  changes nothing about access.
- **Never stored.** `reasoningStrippingProcessor` (`app/mastra/reasoning-processor.ts`)
  sits on the `outputProcessors` of every agent with `memory:`. Output processors run
  after the response streamed and before memory persists it, so a teacher's live
  stream is untouched and no reload, transcript, export or SQL read can surface a
  scratchpad. The current turn's reasoning is scrubbed from the outgoing request
  separately (`stripAssistantReasoning`, `docs/ai-models.md`).
- **Whether there is a block is the provider's and model's answer.** OpenRouter
  models that return reasoning text and SCCH's vLLM models show one; Foundry's gpt-5.x
  returns none on Chat Completions; `reasoning: none` shows none.

## Student photos (`lib/image-normalize.ts`)

Every photo a student picks (the tutor chat, quiz photo answers) is decoded,
straightened, bounded and re-encoded in the browser by `normalizeStudentImage` before
it is sent. The file header explains why (phone resolution, EXIF orientation a
server-side decoder ignores, HEIC). `lib/answer-images.ts` keeps the send limits and
the server-side `validateAnswerImages`, and stays free of DOM code because the
`"use server"` module `lib/quiz-actions.ts` imports it.

- **`MAX_RAW_IMAGE_BYTES` and `MAX_IMAGE_BYTES` are different limits.** The first
  bounds what may be picked, the second what may be sent; the normalizer enforces the
  send cap on its output. `/api/chat` checks the send cap again on each `data:` URL.
- **The accept string carries dot-extensions** (`IMAGE_ACCEPT_WITH_EXTENSIONS`): some
  file providers hand over an empty `File.type`.
- **Pass-through is narrow.** A file goes through untouched only if it is JPEG or
  PNG, within the edge and send caps, with no orientation tag and, for a PNG, no
  possible alpha. Everything else is flattened onto white and re-encoded, which also
  strips EXIF, including GPS.

A rejected photo shows `components/image-error-notice.tsx` with a copyable,
content-free report (`lib/image-report.ts`: no pixels, no filename). `/image-check`
(`app/image-check/`) is the same report as a page, for a photo that uploads fine but
is misread. It is signed-in but not teacher-only, runs the production normalizer, and
nothing leaves the browser.

## Markdown rendering

Assistant text renders through `MarkdownRenderer` (`app/markdown-renderer.tsx`), so
math and code look as in the writing view. The same renderer shows untrusted student
Markdown (`docs/writing.md`), so it runs with no `rehype-raw`; react-markdown does not
parse raw HTML. A student's own message renders as plain text.

## Decisions an agent would otherwise undo

- **No protocol layer between Mastra and the chat** (AG-UI, CopilotKit). There is one
  UI client, and the AI SDK's UI message stream is Mastra's native output; a
  translation layer only adds behaviour to work around.
- **`MarkdownRenderer`, not Streamdown**, for one math and code look everywhere.
  It accepts the `\(…\)` and `\[…\]` formulas models write (`lib/tex-delimiters.ts`).
- **The UI follows the shadcn/ui AI Elements patterns**, written into
  `components/chat/` in Novedu's tokens, not installed as a package.
- **Stop stops the display only**; the run finishes and is stored (The route).

## Gotchas

- `ai` and `@ai-sdk/react` move together and stay exact-pinned; `@mastra/ai-sdk`
  must not pull a second copy of `ai` (`npm ls ai`).
- `handleChatStream()` needs `version: "v6"` while the app is on AI SDK 6.
- A blocked message arrives as a `data-tripwire` part whose `data.reason` is the
  block text; the component shows it as the block notice.
- A failed turn leaves an assistant row with an `error` part in `mastra_messages`;
  the allowlist drops it on load, and the model never gets it back.
- A signed-out browser gets no 401: `proxy.ts` redirects the request to the sign-in
  page, a 200. The transport turns that into the signed-out message.
- A send that dies in the browser leaves no trace on the server. A turn that fails
  inside the stream is a `recordError` of area `chat-run`.
- Stop, then an immediate new message, starts a second run on the thread while the
  first still finishes on the server; the second run does not see the first reply.
- MCP Apps need AI SDK 7, which also moves the `@ai-sdk/openai-compatible` pin line.

## Tests

- The gate, the body rule's wiring and the reasoning choice:
  `app/api/chat/route.unit.test.ts` (no DB, no LLM).
- The body rule itself: `lib/chat-request.unit.test.ts`.
- The allowlist and the conversion of stored rows: `lib/chat-history.unit.test.ts`.
- The server end to end (real route, agent, memory and processors on PGlite, a
  scripted model): `app/api/chat/chat-server.unit.test.ts`. Stored-once, history,
  the writing draft, tripwire, reasoning, error text and a client that went away are
  proven here (`docs/testing.md`, "The chat server").
- What a person sees: `components/chat/novedu-chat.browser.test.tsx` (scripted
  transport) and the module shells in
  `app/_tutor/tutor-chat.browser.test.tsx`, `app/[code]/_writing/writing-chat.browser.test.tsx`
  and `app/[code]/_quiz/quiz-discussion.browser.test.tsx`.
- The journeys that need the whole app: `e2e/chat.spec.ts`, against the fake LLM, plus
  its `@live-llm` twins on the real vision and thinking models. The other modules'
  chats: `e2e/writing.spec.ts`, `e2e/quiz.spec.ts`.

## Before a dependency bump

Before bumping `ai`, `@ai-sdk/react`, `@mastra/ai-sdk` or `@mastra/core`, re-check
and let the tests above prove:

- that `handleChatStream()` still forwards unknown `params` only where the route puts
  them (the body rule depends on what it consumes);
- the stored part shapes `toAISdkMessages()` returns (text, `file`, `tool-board`),
  which the allowlist expects;
- the tripwire part (`data-tripwire` with `data.reason`);
- that a run without `abortSignal` still finishes and is stored once after the
  client goes away (`chat-server.unit.test.ts`).

Then run `npm run test:e2e:live-llm` locally for the real vision and thinking models
and the provider smoke tests (`docs/testing.md`).
