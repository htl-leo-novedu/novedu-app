# Tutor board (drawings in the tutor chat)

A tutor granted the built-in `board` tool (`docs/tutor-tools.md`) draws diagrams
while it explains and changes the **same** drawing when the student follows up. The
drawing lives in a pane beside the chat (above it on phones), so no images pile up
in the conversation. What teachers and students see is in
`activities/tutors/README.md` and the teacher guide's tutors chapter.

These must hold; each is explained below:

- No table or column holds the board: it is the replay of the thread's successful
  `board` calls (The approach).
- A student never sees a board error: a rejected call changes nothing visible, and
  a failed render keeps the last good image (The step language; Rendering).
- No SVG markup on the page, and no external request from the student's browser
  except Excalidraw's font CDN (Rendering).
- Model text lands only in Excalidraw text, the image's alt attribute or the live
  region: plain text, never HTML (Client).
- `lib/board/` stays pure (no `app/**`, DB or Excalidraw import): the catalog
  imports it, so it is inside the CLI bundle's grep-guarded closure
  (`docs/cli-prompts.md`).
- The platform never mentions the tool in the prompt; authors do, in
  `tutor_instructions`.
- `BOARD_DESCRIPTION` was tuned against GPT-6 Luna, the only model the board is
  verified on. Change it only with a live re-check.

## The approach

The model decides **what** to draw through a small JSON step language; Novedu owns
all geometry. The model never gives coordinates: it picks a board kind (`grid`,
`sequence`, `bits`), grid cells or drawing order, colour names and arrow styles.
Novedu lays everything out deterministically and renders it with
[Excalidraw](https://github.com/excalidraw/excalidraw) (the npm package, used as a
renderer only: no editor, no hosted service).

A board is the **replay of the thread's successful `board` calls**, so it needs no
storage of its own. It comes back with a resumed or reopened conversation, and
"Start over" empties it. The only trace outside the messages is a count: every
successful call of a conversation is metered as one board drawing
(`docs/usage-metering.md`), which the secret start-page badge "On the Board" reads
(`lib/achievements/catalog.ts`).

## The step language

The tool's description (`BOARD_DESCRIPTION` in `lib/tutor-tools/catalog.ts`) is the
model's only documentation of the ops. Two rules it does not spell out, enforced by
`apply` (`lib/board/model.ts`): `change` never moves a part (to move one, remove it
and draw it again), and removing a group removes only its frame, its members move up
one level.

The input schema is deliberately loose (`{steps: object[]}`): the board's own
checks explain a malformed step, naming the ids on the board and how to fix it.

**All or nothing.** Structural problems (unknown op, bad or reused id, taken cell, a
group frame that would swallow a non-member, `LIMITS`) are errors: nothing of the
call is applied, the tool returns `{ok: false, errors}`, and the model retries.
Cosmetic problems (a highlight or remove of an unknown id) are warnings on an
applied call, because a retry costs a whole extra model round. A successful call
returns the board's summary, which lists every id on it, so the model always knows
what it can refer to. Ids are never reused, not even after a remove.

## Where the pieces live

```
lib/board/                 pure, CLI-bundle-safe (inside the prompt-dump grep-guard closure)
  model.ts                 apply / summary / replay: the checks and the state
  layout.ts                state → Excalidraw element skeletons; finish() after measuring
  calls.ts                 successful board calls in stored Mastra or AG-UI messages; chat markers
  describe.ts              status line, alt text (plain text only)
lib/tutor-tools/catalog.ts the `board` entry: description, loose schemas, pure executor
app/mastra/tutor-tools.ts  the binding: supplies the executor's prior calls, meters drawings
lib/tutor-board-store.ts   the thread's stored board calls (raw SQL, scoped by thread + code)
lib/conversation-collapse.ts  toAguiChatMessages: the reload snapshot carries board calls
app/_tutor/board/          the client: frame, renderer, sheet rules, camera
```

### Server: a stateful executor

The catalog's executor is pure and replays the thread's earlier successful calls
before applying the new one; the binding gathers them from **every** stored message
of the thread (not only the 40-message memory window) plus this run's unstored calls
(`docs/tutor-tools.md`, "Stateful tools"). A database error fails the call rather
than drawing on a board it cannot see. A run without a thread, the eval tutor, uses
only its own calls, so every eval turn starts with an empty board
(`docs/cli-eval.md`).

Known limitations:

- The model sees only the last 40 messages, so in a very long conversation it may
  no longer see its earliest board calls. Every successful result carries the whole
  board's summary, so the latest one tells it what is on the board, and a reused id
  is rejected and retried.
- Two `board` calls in the **same model step** (parallel tool calls) are each
  checked against the board as it was before that step. Both can succeed; when the
  board is replayed in order and the second no longer applies (a reused id, a taken
  cell), `replay` skips it, so that part of the drawing is missing. Luna draws in
  one call per step in practice, so the calls are not serialised.

### Reload, resume, previous conversations

The tutor's `connect` snapshot (`toAguiChatMessages`) rebuilds a reply that drew in
the shape the live stream had, so the browser rebuilds the board from it exactly as
it does live. `HistorySnapshotRunner` already drops the in-process replay of tool
calls parented on stored messages, so the board appears once (`docs/chat-copilotkit.md`).
Rejected calls and other tools stay out of the snapshot; the teacher's transcript
view and the conversation export are unchanged.

### Client: derived, never stored

The frame (`app/_tutor/board/board-frame.tsx`) wraps the chat, and only for a tutor
granted `board`. It has one entry per chat: `BoardFrame` goes through `ModuleChat`'s
`frame` slot, inside the CopilotKit provider; `BoardFrameFromUi` goes through
`NoveduChat`'s `frame` and gets the new chat's messages directly. Both show the same
pane, which replays the successful `board` calls in the chat's messages through the same
`lib/board` code the server runs and keeps no copy of its own: live runs and restored
conversations go through one path, and "Start over" remounts the chat and so empties it.

Tool calls reach the browser whole, after they finished (the route's `MastraAgent`
runs without `streamServerToolCalls`), so there is no partial drawing state: the
pane appears or changes when a successful result arrives.

The only tool output in the chat is the board's marker, a CopilotKit tool-call
renderer (`useRenderTool`): one pill per reply however many calls it made, nothing
for a rejected call (`boardPillLabels` in `lib/board/calls.ts`).

The layout keeps unchanged parts where they were when the drawing grows (fixed grid
cells and sequence pitches), so a change crossfades over the old image without
anything jumping. The
phone sheet's states and the camera are pure rules in `app/_tutor/board/sheet.ts`.
The alt text and the live region's announcements are built from the board model
as plain text (`lib/board/describe.ts`).

### Rendering: PNG, never SVG

`app/_tutor/board/render.ts` turns the board into a PNG blob shown as an `<img>`.

- **Never SVG.** An Excalidraw SVG shown as an `<img>` can only use its embedded
  font, which renders text about 20% wider than Excalidraw measured, so labels
  overflow their boxes. A PNG drawn with the page's loaded fonts is correct, and no
  SVG markup reaches the page (`docs/images.md`).
- **Lazy.** Excalidraw is loaded on the first board; a tutor that never draws never
  loads it.
- **Fonts.** Excalidraw loads its fonts from its default CDN, the only external
  request the board makes. Text measured before they load overflows its box.
- **Theme.** The drawing follows the app's theme (`docs/styling.md`, "Theme"):
  `layout(state, theme)` takes its colours from `PALETTES` (`lib/board/layout.ts`),
  with the same geometry in both. A theme switch renders the drawing again.
- **Failure.** A failed render keeps the last good image
  (`app/_tutor/board/use-board-image.ts`).

### The highlight

A highlight is plain shape properties drawn by Excalidraw itself (`layout.ts`): the
highlighted parts get a marker fill or patch and a thicker line, and the rest fades.
So the highlight is not colour-only. Parts the same call added or changed stay at
full strength without the marker. The marker colour belongs to the drawing, not to
Novedu's chrome: DESIGN.md's amber rule governs the chrome only.
