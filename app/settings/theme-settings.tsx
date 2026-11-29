"use client";

import { useId, useState } from "react";
import { dayLabel } from "@/app/_home/home-ui";
import { FieldError } from "@/components/ui/field";
import { SEGMENTED_NAV, segmentedItemVariants } from "@/components/ui/segmented-nav";
import { festiveWindowOf } from "@/lib/achievements/season";
import type { LocalDate } from "@/lib/achievements/time";
import {
  applyFestiveTheme,
  applyTheme,
  type FestiveTheme,
  shownFestiveTheme,
  type Theme,
} from "@/lib/theme";
import { setFestiveThemeAction, setThemeAction } from "@/lib/theme-actions";
import { cn } from "@/lib/utils";

// The Settings page's "Appearance" section (docs/home.md → Settings page): two
// choices of this device (lib/theme.ts) — the colour theme and the festive
// theme (Automatic by default: Christmas from a week before the first Sunday of
// Advent to 6 January). Native radios styled as a segmented row, so arrow keys and the
// radio-group semantics come for free. A pick applies at once and is then
// stored in the device's cookie; when storing fails the pick still holds until
// the page is reloaded, and the section says so.

const THEME_OPTIONS: { value: Theme; label: string }[] = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "system", label: "Same as device" },
];

const FESTIVE_OPTIONS: { value: FestiveTheme; label: string }[] = [
  { value: "auto", label: "Automatic" },
  { value: "christmas", label: "Christmas" },
  { value: "none", label: "Off" },
];

/** The festive row's hint: when Automatic shows Christmas, and whether it does now. */
function festiveHint(today: LocalDate): string {
  const { start, end, active } = festiveWindowOf(today);
  const automatic = active
    ? `Automatic shows Christmas now, until ${dayLabel(end)}.`
    : `Automatic shows Christmas from ${dayLabel(start)}, a week before Advent, to ${dayLabel(end)}.`;
  return `${automatic} Christmas keeps it on all year, Off keeps it off.`;
}

const SAVE_FAILED =
  "Your choice could not be saved right now. It applies until you reload the page.";

export function ThemeSettings({
  initialTheme,
  initialFestive,
  today,
}: {
  initialTheme: Theme;
  initialFestive: FestiveTheme;
  /** The server's Vienna-local date, which resolves Automatic. */
  today: LocalDate;
}) {
  const [theme, setTheme] = useState(initialTheme);
  const [festive, setFestive] = useState(initialFestive);
  const [error, setError] = useState<string | null>(null);

  async function chooseTheme(next: Theme) {
    setTheme(next);
    setError(null);
    applyTheme(next);
    const saved = await setThemeAction(next).catch(() => null);
    if (!saved?.ok) setError(SAVE_FAILED);
  }

  async function chooseFestive(next: FestiveTheme) {
    setFestive(next);
    setError(null);
    applyFestiveTheme(shownFestiveTheme(next, today));
    const saved = await setFestiveThemeAction(next).catch(() => null);
    if (!saved?.ok) setError(SAVE_FAILED);
  }

  return (
    <div className="flex flex-col gap-4">
      <ChoiceRow
        legend="Colour theme"
        hint="“Same as device” follows your system’s light or dark setting."
        options={THEME_OPTIONS}
        value={theme}
        onChoose={chooseTheme}
      />
      <div className="border-foreground/10 border-t" />
      <ChoiceRow
        legend="Festive theme"
        hint={festiveHint(today)}
        options={FESTIVE_OPTIONS}
        value={festive}
        onChoose={chooseFestive}
      />
      <p className="text-foreground/65 text-sm">Both choices are saved on this device.</p>
      {error ? <FieldError>{error}</FieldError> : null}
    </div>
  );
}

function ChoiceRow<T extends string>({
  legend,
  hint,
  options,
  value,
  onChoose,
}: {
  legend: string;
  hint: string;
  options: { value: T; label: string }[];
  value: T;
  onChoose: (next: T) => void;
}) {
  const name = useId();
  const hintId = useId();
  return (
    <fieldset
      aria-describedby={hintId}
      className="grid gap-x-6 gap-y-2 sm:grid-cols-[10rem_minmax(0,1fr)] sm:items-start"
    >
      <legend className="float-left pt-2.5 font-medium text-sm">{legend}</legend>
      <div className="flex flex-col gap-1.5">
        <div className={cn(SEGMENTED_NAV, "self-start")}>
          {options.map((option) => (
            <label
              key={option.value}
              className={cn(
                segmentedItemVariants({ active: value === option.value }),
                "cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-offset-2",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={value === option.value}
                onChange={() => onChoose(option.value)}
                className="sr-only"
              />
              {option.label}
            </label>
          ))}
        </div>
        <p id={hintId} className="max-w-prose text-foreground/65 text-sm">
          {hint}
        </p>
      </div>
    </fieldset>
  );
}
