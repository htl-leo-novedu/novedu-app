"use client";

import { useSyncExternalStore } from "react";

const noSubscribe = () => () => {};

/** False on the server and during hydration, true from the first client render after. */
export function useLocalTime(): boolean {
  return useSyncExternalStore(
    noSubscribe,
    () => true,
    () => false,
  );
}

// Renders a unix timestamp (seconds) in the VIEWER's local time. Must be a
// client component: the server doesn't know the user's timezone. Server render and
// hydration show UTC; the first client render after it switches to local time. The
// switch needs the two renders to differ: React keeps the server's text when only the
// hydrating render produces another one. A `null` timestamp (e.g. an open-ended
// code's missing window bound) renders the `fallback` text instead. `dateOnly`
// drops the time of day (the folded phone list's short facts).
export function LocalTime({
  seconds,
  fallback = "—",
  dateOnly = false,
}: {
  seconds: number | null;
  fallback?: string;
  dateOnly?: boolean;
}) {
  const local = useLocalTime();
  if (seconds === null) return <span>{fallback}</span>;
  const date = new Date(seconds * 1000);
  const zone = local ? undefined : { timeZone: "UTC" };
  const locale = local ? undefined : "en-US";
  return (
    // Server and browser may format the same UTC time with different spaces.
    <time dateTime={date.toISOString()} suppressHydrationWarning>
      {dateOnly ? date.toLocaleDateString(locale, zone) : date.toLocaleString(locale, zone)}
    </time>
  );
}
