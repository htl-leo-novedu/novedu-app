# Christmas theme

Seasonal decoration designed by **Melanie Bauer** ([@melanie-bauer](https://github.com/melanie-bauer), PR #256). Almost everything lives in this folder, so the theme is easy to review, switch off and find again next Advent.

## What it does

The theme is on from a week before the first Sunday of Advent to 6 January (Vienna time), and nothing shows the rest of the year. There is no setting: the root layout renders `<html data-festive="christmas">` (or `none`) from the date (`festiveThemeOn`, `season.ts`), and every festive piece shows only through the `christmas:` Tailwind variant. It never touches dark mode or the app's own colour tokens.

- **Status bar, on every page:** evergreen instead of slate, faint falling snow (stopped under reduced motion), a string of lights, and a gold star before the app name.
- **Code field:** a pine garland border with two holly clusters.
- **Time to refresh:** gold medals wear a Santa hat.
- **XP bar:** fills cookie brown.
- **Advent card** on the student start page, from the first Sunday of Advent to 6 January: the student's own tree (one bauble per active Advent day, a candle per Advent week), the Advent Sundays and a cookie jar with one slot per December day. It reads the student's usage days itself (`loadStudentUsage`), so the start page's data and cache are untouched.

No badges, no database change and no stored setting.

## Files

| File | What |
| --- | --- |
| `festive.css` | The `christmas:` variant, the festive colour tokens (light and dark), snow, lights, garland and the XP bar colour |
| `season.ts` | Advent dates, the festive window and the Advent card's data (pure) |
| `decor.tsx` | `FestiveDecor`, `FestiveStar`, `Garland`, `SantaHat`, `CookieIcon` |
| `advent-card.tsx` | The Advent card (`AdventSection`) |
| `*.test.ts(x)` | Unit tests for the dates, browser tests for the decoration |

## Hooks outside this folder

- `app/globals.css`: the `@import` of `festive.css`
- `app/layout.tsx`: the `data-festive` attribute (and its two imports)
- `components/status-bar.tsx`: `<FestiveDecor />` and the `relative christmas:bg-emerald-950 christmas:pb-3` classes
- `components/nav-menu.tsx`: `<FestiveStar />`
- `app/code-entry.tsx`: the `festive-garland` wrapper, `<Garland />` and the `christmas:` classes on the form and input
- `app/_home/refresh-section.tsx`: the `relative` wrapper around the medal disc and `<SantaHat />`
- `app/page.tsx`: `<AdventSection>` in its `Suspense`
- `docs/styling.md`: the "Festive theme" section

## Removing it

Revert the commit that added it. Without the commit at hand: delete this folder, run `npm run typecheck` (every remaining import fails), then `git grep -nE "festive|christmas:"` for the classes and comments the compiler cannot see.
