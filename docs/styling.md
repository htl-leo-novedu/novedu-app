# Styling

Tailwind CSS v4 is the app's styling system. This doc is the contract for any `className` work: tokens, the reuse boundary, layer discipline, and the seams third-party CSS (CopilotKit, KaTeX, CodeMirror) plugs into.

These must hold; each is explained below:

- All app CSS stays inside the declared `@layer`s (Layer discipline).
- Colours are tokens or `foreground/N` steps; a stock palette class gets a `dark:` partner; no bare hex in a component (Tokens, Theme).
- Only `THEME_SCRIPT` (`lib/theme.ts`) sets the `dark` class on `<html>` (Theme).
- A recipe used twice becomes a primitive; no `@apply`; no CSS Modules (Reuse boundary, Stack).
- Every keyboard shortcut goes through `lib/keyboard-shortcuts.ts` (Keyboard shortcuts).

## Stack

- **Tailwind v4, CSS-first.** There is no `tailwind.config.js`; the whole configuration lives in `app/globals.css`, built through `postcss.config.mjs`.
- **Sources are allowlisted**: only `app/`, `components/` and `lib/` generate utilities (the reason is commented in `globals.css`). A class string that appears only under `tests/`, `e2e/` or `test-fixtures/` compiles to nothing, so a harness there sets its layout geometry with inline styles, not classes. Tests colocated under the three allowlisted directories *are* scanned.
- **No CSS Modules.** No `*.module.css` under `app/` or `components/` (`tests/unit/styling-invariants.unit.test.ts`): a recipe goes into utilities in its component or into a `components/ui/` primitive.
- `class-variance-authority` and `clsx` + `tailwind-merge` (through `cn()`) are the only styling runtime dependencies.

## Tokens

Plain values live on `:root` in `app/globals.css` and are mapped onto Tailwind tokens with `@theme inline`. Names follow **shadcn/ui** (`background`, `foreground`, `primary`, `muted`, `border`, `ring`, `radius`, …) so shadcn components drop in later unchanged. The start page's tokens (brand, calendar ramp, badge families, amber notice tints) are tokens like the rest (`docs/home.md`).

- Fonts come from `next/font` and are wired to `--font-sans` / `--font-mono`. Components never name a font; they use `font-mono` where needed.
- **Derived tints use the opacity ramp on `foreground`**, not new hex values:

  | Utility | Role |
  |---|---|
  | `foreground/5` | hover wash |
  | `foreground/10` | badge/chip background |
  | `foreground/15` | hairline borders, dividers |
  | `foreground/25` | control borders (inputs, buttons) |
  | `foreground/55`–`/70` | muted/secondary text |

  Anything outside the ramp snaps to a token or a stock palette color (`red-700`, `blue-600`, …). Never introduce a bare hex in a component.

## Theme

Light, Dark or "Same as device", chosen per device on the Settings page (`app/settings/theme-settings.tsx`) and stored in a cookie (`lib/theme-actions.ts`). It is a display preference of the device, so there is no user id and no database row.

- **Only `THEME_SCRIPT` sets the `dark` class.** The root layout renders the cookie as `<html data-theme>`; the script, inlined in `<head>`, turns that into the `dark` class before the first paint and keeps it current (`lib/theme.ts`). React renders only `data-theme`, so hydration and re-renders never fight over the class. The script is a static constant: never interpolate a value into it.
- **Write tokens first.** Almost every colour is a token or a `foreground/N` step and switches by itself. A stock palette class gets a `dark:` partner (e.g. the `Badge` tones' `dark:text-*-300`), which keeps the light theme unchanged.
- **Text on a fill.** A fill in a status token (`bg-destructive`, `bg-success`, `bg-warning`) takes `text-background`, not `text-white`: the dark status colours are light steps. A fill in a fixed stock step that is dark in both themes (the solid `Badge`'s coloured tones, the slate-900 status bar, the tooltip) keeps `text-white`.
- Hosted images get a white backing in dark mode (`ContentImage`, `ImageLightbox`), because teacher diagrams are often black on transparent.
- **JS-coloured widgets** (CodeMirror, the Prism theme in `CodeBlock`, the tutor board, the charts) cannot follow a CSS variant; they read `useIsDark()` (`lib/use-is-dark.ts`) so a switch repaints them.
- **CopilotKit** needs no code of its own: its stylesheet switches its own palette and its `cpk:dark:` utilities under a `.dark` ancestor, and the app's dark neutrals use the same values. That is undocumented library behaviour, guarded by `e2e/settings.spec.ts` ("the CopilotKit chat follows the dark theme").

## Reuse boundary

The core rule: **formatting for a repeated construct is written once.**

- Reusable primitives live in `components/ui/` as cva components. A primitive owns its full recipe; variants (`variant`, `size`) are cva options, not copy-pasted class strings.
- A recipe with **behaviour** is a component, not a class string: `DialogShell` owns every modal, `ConfirmDialog` every "are you sure?", `PageBody` (`components/page-main.tsx`) owns the page gutter, scroller and grey page canvas, `HelpTip` owns the explanation tooltip.
- Pure-look recipes shared by a few surfaces are exported class constants or cva functions in `components/ui/`, composed with `cn()` deltas.
- **≥2 uses ⇒ promote.** If the same visual recipe appears in two places, it becomes a primitive, a cva variant, or a prop of the owning shared component (`components/list-table.tsx` owns table chrome, `ModuleChat` owns the chat container, `MarkdownRenderer` owns prose). Duplicated class soup across pages is a review-blocker.
- One-off chrome (the nav bar, the health grid, a page's unique layout) is styled inline with utilities in its single component. No indirection for things that exist once.
- `@apply` is not used; reuse happens in components, not CSS.
- **Page width**: every surface is bounded at `max-w-7xl`. The only exception is `PageBody`'s `wide` prop for the list pages (`docs/filtered-lists.md`). Content surfaces on the grey canvas (tables, cards, editors) carry `bg-card` or `bg-background`.
- Which routes are bare, without the status bar, is `components/app-chrome.tsx`.

### The `cn()` contract

Every component with a `className` prop merges it with `cn(base, className)` (`lib/utils.ts`), so callers pass **deltas** (e.g. `className="h-full"`) and win on conflict. A `<Link>` or `<a>` styled like a button uses the exported `buttonVariants` instead of copying the recipe.

## Layer discipline

- **All app CSS lives inside the layers** declared at the top of `app/globals.css`. An unlayered rule beats every layered one and silently overrides utilities, including CopilotKit's: its precompiled stylesheet (`cpk:`-prefixed utilities) merges into the same-named layers. The one sanctioned unlayered rule is the `.copilotKitChat` scrollbar-gutter fix, documented inline in `globals.css`.
- The CopilotKit stylesheet imports stay at the chat entry points (`app/module-chat.tsx`, the transcript `ConversationView`), never hoisted to the root layout.
- If a custom `@utility` is ever added, `cn()` needs `extendTailwindMerge` so tailwind-merge understands it; plain token-based utilities need nothing.

## Markdown and third-party surfaces

- **Markdown always renders through `MarkdownRenderer`** (`app/markdown-renderer.tsx`), which owns the typography `prose` setup and its overrides of CopilotKit's own prose.
- KaTeX ships its own unlayered CSS, imported in `app/layout.tsx` before `globals.css`; it beats layered rules by design. Never restyle `.katex*` internals.
- CodeMirror is styled from the outside: wrapper utilities plus arbitrary-variant reaches like `[&_.cm-editor]:h-full`. `.cm-*` class internals are e2e-test hooks, so leave them alone.

## Breakpoints and dynamic values

- Tailwind defaults only; mobile-first (`md:`), exact complements via `max-md:`.
- **`md` (48rem) is shared state with JS**: the writing surface's `SIDE_BY_SIDE_QUERY` matchMedia uses the same 48rem. Change one, change both (`docs/writing.md`).
- Runtime-computed values flow through CSS variables set in a `style` prop and consumed by static arbitrary-value utilities (e.g. `style={{ "--editor-grow": … }}` + `flex-[var(--editor-grow,1)_1_0]`). Class strings stay static so the scanner sees them.
- Values snap to Tailwind's default scale; an arbitrary value is acceptable only where a real constraint demands it, with a comment saying which.

## Keyboard shortcuts

Every shortcut goes through `lib/keyboard-shortcuts.ts`, never a hand-rolled `onKeyDown` key check. The file lists them.

- Ctrl/⌘+Enter submits a multi-line field and keeps plain Enter as a newline.
- Ctrl/⌘+S is a page-level listener, so it works from inside CodeMirror or a chat box, and it suppresses the browser's "Save page" while enabled.
- The callback applies the same guards as the button it mirrors (busy, empty, not dirty); the shortcut never does more than a click.
- The control that owns a shortcut carries its `aria-keyshortcuts` constant and a `title` hint with the platform's key name. No inline hint, no overlay.
- A chat input sends on Enter and keeps Shift+Enter as a newline (`onChatEnter`; the CopilotKit chats handle Enter themselves).
- Enter stays native everywhere else: a single-line form submits on it.

## Festive theme

The Christmas theme is decoration only and lives almost entirely in `components/festive/`; what it shows, its hooks outside the folder and how to remove it are in [its README](../components/festive/README.md). Festive pieces show only through the `christmas:` variant from `components/festive/festive.css`, which combines with `dark:` and never touches the colour theme.
