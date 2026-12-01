# Styling

Tailwind CSS v4 is the app's styling system. This doc is the contract for any `className` work: tokens, the reuse boundary, layer discipline, and the seams third-party CSS (CopilotKit, KaTeX, CodeMirror) plugs into.

Research current Tailwind docs in context7 (`ctx7` CLI) before styling work — v4 is CSS-first and its idioms (`@theme`, `@plugin`, `@utility`, opacity modifiers) differ from most training data.

## Stack

- **Tailwind v4, CSS-first.** There is no `tailwind.config.js`. The entire configuration lives in `app/globals.css`: a leading `@layer` order statement, `@import "tailwindcss"`, `@plugin "@tailwindcss/typography"`, the token block, and a handful of `@layer base` rules. The build hook is `postcss.config.mjs` (`@tailwindcss/postcss`), picked up by Turbopack for `dev`, `build`, and the Vitest browser project alike.
- Sources are **allowlisted**: `@import "tailwindcss" source(none)` plus explicit `@source` lines for `app/`, `components/`, and `lib/`. Docs, teaching YAML (`activities/`), and the top-level test trees (`tests/`, `e2e/`, `test-fixtures/`) are never scanned, so a class-shaped string there can't generate (or break) CSS. Unit and browser tests colocated under `app/`, `components/`, and `lib/` *are* scanned, so a class string that appears only in such a test still lands in the stylesheet.
- `class-variance-authority` (variants), `clsx` + `tailwind-merge` (via `cn()`) are the only styling runtime deps.

## Tokens

Plain values live on `:root`, mapped onto Tailwind tokens via `@theme inline` — both in `app/globals.css`. Names follow **shadcn/ui** (`background`, `foreground`, `primary`, `muted`, `border`, `ring`, `radius`, …) so shadcn components drop in later unchanged; `success` / `warning` / `destructive` are the status colors (green-700 / amber-700 / red-700).

- **Start-page tokens**: the brand symbol's colours (`brand-deep` / `brand-amber`), the calendar ramp (`heat-0`…`heat-3`), the badge families (`fam-*`, the students' and the teachers' `fam-reach` / `fam-authoring`) and the amber notice tints (`amber-wash` / `-line` / `-halo` / `-ink`) are tokens like the rest, used by the start page (`app/_home`, `docs/home.md`).
- **Light and dark**: `:root` holds the light values, `:root.dark` the dark ones; `color-scheme` follows the theme, never the OS on its own. See [Theme](#theme) below.
- Fonts: Geist via `next/font` variables (`--font-geist-sans`/`--font-geist-mono` on `<html>`), wired to `--font-sans`/`--font-mono` in `@theme inline`. Preflight applies them; components never name fonts directly (`font-mono` where needed).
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

Three choices per device, on the Settings page's **Appearance** section (`app/settings/theme-settings.tsx`): Light, Dark, and "Same as device" (the default, following `prefers-color-scheme`).

- **Storage**: the cookie `novedu-theme` (`light` | `dark` | `system`, httpOnly, one year), written by `setThemeAction` (`lib/theme-actions.ts`) — a display preference of the device, so no user id and no database. An unknown value reads and stores as `system` (`parseTheme`, `lib/theme.ts`).
- **Rendering**: the root layout reads the cookie (`getTheme`, `lib/theme-server.ts`) and renders `<html data-theme>`. `THEME_SCRIPT` (`lib/theme.ts`), inlined in `<head>`, turns that into the `dark` class **before the first paint** and keeps it current — on an OS scheme change and on any change of `data-theme` (a `MutationObserver`). The `dark` class is owned by that script alone; React renders only `data-theme`, so hydration and re-renders never fight over it (`suppressHydrationWarning` on `<html>` covers the class the script adds). The script is a static constant: never interpolate a value into it.
- **Switching**: `applyTheme` sets `data-theme` at once; the script follows. Nothing reloads.
- **CSS**: `@custom-variant dark (&:where(.dark, .dark *))` in `globals.css`. Write tokens first: almost every colour is a token or a `foreground/N` step and switches by itself. A stock palette class gets a `dark:` partner (e.g. the `Badge` tones' `dark:text-*-300`), which keeps the light theme unchanged. Fixed-dark chrome stays dark in both themes (the slate-900 status bar, gaining a hairline in dark; the tooltip lifts to slate-700 in dark). A status fill takes `text-background`, not `text-white` (the dark status colours are light steps). Hosted images get a white backing in dark (`ContentImage`, `ImageLightbox`): teacher diagrams are often black on transparent. The tutor board draws in the theme's colours (`docs/tutor-board.md`, "Rendering").
- **JS-coloured widgets** read `useIsDark()` (`lib/use-is-dark.ts`): CodeMirror's `theme` prop (`YamlEditor`), the Prism theme in `CodeBlock` (`oneLight` / `oneDark`), the tutor board's PNG (`BoardFrame`), and the charts through `useChartColors()` (`components/charts/chart-colors.ts`), so a switch repaints them.
- **CopilotKit** needs no code of its own: its stylesheet switches its own shadcn-neutral palette and its `cpk:dark:` utilities under a `.dark` ancestor, and the app's dark neutrals are the same values. That is undocumented behaviour of the library, guarded by `e2e/settings.spec.ts` ("the CopilotKit chat follows the dark theme").

## Festive theme

A second, independent choice per device on the same **Appearance** section: **Automatic** (the default), **Christmas** or **Off**. Automatic shows Christmas from a week before the first Sunday of Advent to 6 January (`festiveWindowOf`, `lib/achievements/season.ts`) and nothing the rest of the year; Christmas keeps it on all year; Off keeps it off. It is decoration only — it never touches the colour theme, the `dark` class or `useIsDark()`.

- **Storage**: the cookie `novedu-festive` (`auto` | `christmas` | `none`, httpOnly, one year), written by `setFestiveThemeAction` (`lib/theme-actions.ts`, sharing `COOKIE_OPTIONS` with `setThemeAction`). A missing or unknown value reads and stores as `auto` (`parseFestiveTheme`, `lib/theme.ts`). The window is computed from the date on every request, so nothing is stored for it.
- **Rendering**: the root layout resolves the choice for today's Vienna date (`getShownFestiveTheme`, `lib/theme-server.ts`, over the pure `shownFestiveTheme`) and renders `<html data-festive>` as `christmas` or `none` — no script: the attribute is server-rendered, so the first paint is right. The Settings page gets the server's date and resolves a pick the same way before `applyFestiveTheme` sets the attribute at once.
- **CSS**: `@custom-variant christmas` in `globals.css` matches `[data-festive="christmas"]` and its descendants. Every festive piece is always rendered and shown only by `christmas:` (`hidden christmas:block`), so a switch applies without a reload and nothing below the layout branches on the cookie. `christmas:` and `dark:` combine; the festive tokens (`fam-advent`, `festive-pine`, `festive-pine-deep`, `festive-trunk`, `festive-cookie`, `festive-snow`, `festive-heat-1` to `festive-heat-3`) carry their own dark steps in `:root.dark`.
- **The status bar** (`components/status-bar.tsx`, `components/festive-decor.tsx`): evergreen (`christmas:bg-emerald-950`, white ink at about 15:1), with `FestiveDecor` as its first child — `.festive-snow` (two dot lattices on a layer one 48px tile taller than the bar, looping by `transform` alone, stopped under `prefers-reduced-motion`) and `.festive-lights` (a bulb every 24px along the bottom edge), both in the `components` layer — and `FestiveStar` beside the app name. The decor is `aria-hidden` and `pointer-events-none`; the menus follow it in the DOM, so they paint on top, and `christmas:pb-3` keeps the lights under the user pill.
- **The start page** adds its Advent pieces only in the Advent season (`docs/home.md`, "Advent"); the code field's garland (its border turns transparent inside the `.festive-garland` ring of crossed pine needles, with `Garland`'s two holly clusters) and the gold medal's `SantaHat` follow the resolved theme alone.
- Charts, the code editor, the chat, the quiz, writing and coding surfaces and the tutor board are unchanged: the workbench stays quiet.

## Reuse boundary

The core rule: **formatting for a repeated construct is written once.**

- Reusable primitives live in `components/ui/` as cva components (`Button`, `IconButton`, `Input`, `Badge`, `Field`/`FieldLabel`/`FieldError`/`FieldSuccess`, …). A primitive owns its full recipe; variants (`variant`, `size`) are cva options, not copy-pasted class strings. An icon button's tooltip is its native `title`; `iconButtonVariants` makes the icon `pointer-events-none`, because Chrome shows no HTML `title` while the pointer is over inline SVG, so without it the tooltip would only appear on the button's rim (`tests/component/titled-icon-controls.browser.test.tsx`). The same `[&_svg]:pointer-events-none` sits in `buttonVariants` and on every other titled icon control.
- A recipe with **behavior** is a component, not a class string: `DialogShell` (`components/ui/dialog-shell.tsx`) owns every modal's open/close/Escape/backdrop contract and its flex-column shell — height is its cva `size` variant (`tall` default / `fit` shrink-to-fit; never a raw `h-*` delta, see the variant's comment), width a `className` delta; `PageBody` (`components/page-main.tsx`) owns the page gutter + scroll rhythm — and the page **canvas**: a full-bleed gray (the `canvas` token: slate-100, near-black in dark) scroller (the shared `PAGE_CANVAS` constant — negative margins undo `Main`'s centered max-width, so the page scrollbar sits at the window edge) with the content re-centered inside; content surfaces on it (tables, dashboard cards, editors, the writing chat pane) carry `bg-card`/`bg-background`. The viewport-bounded writing split composes `PAGE_CANVAS` without the scroller. **Page width**: every surface is bounded at `max-w-7xl` (1280px); the sole exception is `PageBody`'s `wide` prop, which the list pages use for a `fit-content` column clamped to 1280–1760px and sized by the table (`docs/filtered-lists.md`). The status bar is the dark counterpart (`slate-900`, white ink) and is rendered by the root layout through `AppChrome` (`components/app-chrome.tsx`), which drops it on the bare routes — `/sign-in`, `/device` and everything under `/lti` (the stops on the way from Moodle, `docs/moodle.md`), self-contained screens that name the app in their own body text; directly below it, outside `AppChrome` and so on every route, the root layout renders the **environment ribbon** (`components/environment-ribbon.tsx`, a client component): it maps the browser's `location.hostname` to LOCAL (violet) / DEV (amber) / PROD (emerald), renders nothing on the server or on any other host, and its "X" hides it for the tab's session via `sessionStorage` (a demo build renders the server-side, undismissable DEMO ribbon `components/demo-ribbon.tsx` there instead — `docs/auth.md`, "Demo mode"; both share the markup of `components/ribbon-frame.tsx`); the tutor/quiz-discussion chat surfaces don't use `PageBody` and stay on the white body. Pure-look recipes shared across a couple of surfaces ship as exported class constants composed via `cn()` deltas (`DIALOG_BODY`, `META_LABEL`, `MENU_PANEL`/`MENU_ITEM`, the `CENTERED_CARD*` trio on `Notice`, `SEGMENTED_NAV` + its `segmentedItemVariants` for the chart pages' time filters, `cardVariants` in `components/ui/card.ts` — the content card on the page canvas, with `pad` `none` / `section` / `compact`, `TOOLTIP_SURFACE` in `components/ui/tooltip.ts` — the dark tooltip, positioned by each caller; the explanation tooltip behind an info or question-mark button is the `HelpTip` component, `components/help-tip.tsx`, which owns its hover/focus/Escape contract, WCAG 1.4.13). A kind (module) pill is the shared `ModuleBadge` component (`components/module-badge.tsx`).
- **≥2 uses ⇒ promote.** If the same visual recipe appears in two places, it becomes a primitive, a cva variant, or a prop of the owning shared component (`DataList` owns table chrome, `ModuleChat` owns the chat container, `MarkdownRenderer` owns prose). Duplicated class soup across pages is a review-blocker.
- One-off chrome (the nav bar, the health grid, a page's unique layout) is styled inline with utilities in its single component — no indirection for things that exist once.
- `@apply` is not used; reuse happens in components, not CSS.

### The `cn()` contract

`cn()` (`lib/utils.ts`) = `twMerge(clsx(...))`. Every component with a `className` prop merges it via `cn(base, className)`, so callers pass **deltas** (e.g. `className="h-full"`) and win on conflict. Components that style `<Link>`/`<a>` like a button consume the exported `buttonVariants` instead of duplicating the recipe.

## Layer discipline

`app/globals.css` opens with `@layer theme, base, mantine, components, utilities;`.

- **All app CSS lives inside these layers.** An unlayered rule beats every layered one and silently overrides utilities — including CopilotKit's: its precompiled stylesheet (`@copilotkit/react-core/v2/styles.css`, Tailwind v4 with `cpk:`-prefixed utilities) merges into the same-named layers. The single sanctioned unlayered rule is the `.copilotKitChat` scrollbar-gutter fix, documented inline in `globals.css`.
- The `mantine` layer is reserved (empty): adding Mantine later is importing its `styles.layer.css`, which slots between `base` and `components` without reshuffling.
- shadcn/ui needs no layer work — its components are utility-based and the token names already match.
- The CopilotKit stylesheet imports stay at the chat component entry points (`app/module-chat.tsx`, the transcript `ConversationView`) — never hoisted to the root layout.
- If a custom `@utility` is ever added, `cn()` needs `extendTailwindMerge` so tailwind-merge understands it; plain token-based utilities need nothing.

## Markdown and third-party surfaces

- **Markdown always renders through `MarkdownRenderer`** (`app/markdown-renderer.tsx`), which wraps output in typography's `prose` (preflight strips UA heading/list defaults; prose restores real ones). Prose colors are re-mapped to `foreground` in `globals.css`; inline-code backticks are suppressed (with `!important`, since CopilotKit's own `cpk:prose` around each chat message adds them in the same layer); `CodeBlock` opts out via `not-prose` and owns its chrome (the `react-syntax-highlighter` `oneLight` / `oneDark` theme objects, picked by the theme).
- KaTeX ships its own unlayered CSS, imported in `app/layout.tsx` before `globals.css`; it beats layered rules by design. Never restyle `.katex*` internals.
- CodeMirror is styled from the outside: wrapper utilities plus arbitrary-variant reaches like `[&_.cm-editor]:h-full`. `.cm-*` class internals are e2e-test hooks — leave them alone.

## Breakpoints and dynamic values

- Tailwind defaults only; mobile-first (`md:`), exact complements via `max-md:`.
- **`md` (48rem) is shared state with JS**: the writing surface's `SIDE_BY_SIDE_QUERY` matchMedia uses the same 48rem — change one, change both (see `docs/writing.md`).
- Runtime-computed values flow through CSS variables set in a `style` prop and consumed by static arbitrary-value utilities (e.g. the writing split panes: `style={{ "--editor-grow": … }}` + `flex-[var(--editor-grow,1)_1_0]`). Class strings stay static so the scanner sees them (markdown is excluded from scanning — see Stack).
- Values snap to Tailwind's default scale; an arbitrary value is acceptable only where a real constraint demands it, with a comment saying which.

## Keyboard shortcuts

Every shortcut goes through `lib/keyboard-shortcuts.ts` — never a hand-rolled `onKeyDown` key check.

- **Ctrl/⌘+Enter submits a multi-line field**: `onKeyDown={onModEnter(submit)}` on the textarea, which keeps plain Enter as a newline. Used by the quiz answer and the report description.
- **Ctrl/⌘+S saves an editor page**: `useSaveShortcut(save, enabled)` — a page-level listener, so it works from inside CodeMirror or a chat box, and it always suppresses the browser's "Save page" while enabled. Used by the writing surface (attributed activities only) and the `/files` create/edit forms.
- The callback applies the same guards as the button it mirrors (busy, empty, not dirty); the shortcut never does more than a click.
- Both modifiers work on every platform. The hint is the button's native `title` with the platform's name from `useShortcutHint` (`Save (Ctrl+S)` / `Save (⌘+S)`), plus `aria-keyshortcuts` (`SUBMIT_KEYSHORTCUTS` / `SAVE_KEYSHORTCUTS`) on the control that owns the shortcut — the textarea for Ctrl/⌘+Enter, the button for Ctrl/⌘+S. No inline hint, no overlay.
- Enter stays native everywhere else: a single-line form submits on it, and the CopilotKit chats send on Enter (Shift+Enter = newline) by themselves.
- The quiz moves focus with the flow: the verdict focuses Next/Finish, Next/Skip focuses the next answer box. The first question is not focused on load, so a phone keyboard doesn't pop up uninvited.

## Lint and formatting

- Biome sorts utility classes (`nursery.useSortedClasses`, applied by `npm run check:fix`) in `class`/`className` attributes and inside `cn`/`cva`/`clsx` calls.
- `biome.json` enables `css.parser.tailwindDirectives` (Biome parses `@theme`/`@plugin`) and `css.parser.cssModules`.
- Accessibility helper: use the built-in `sr-only`.
