import type { SVGProps } from "react";
import { cn } from "@/lib/utils";

// The Christmas theme's decoration (README.md in this folder).
// Server-safe (no "use client"): every piece is always rendered and shown only
// under `<html data-festive="christmas">` through the `christmas:` variant.
// Decorative only —
// hidden from assistive technology and transparent to the pointer.

/** Falling snow and a string of lights, behind the status bar's controls. */
export function FestiveDecor() {
  return (
    <div
      aria-hidden="true"
      data-testid="festive-decor"
      className="pointer-events-none absolute inset-0 hidden overflow-hidden christmas:block"
    >
      <div className="festive-snow" />
      <div className="festive-lights" />
    </div>
  );
}

/** A small gold star beside the app name. */
export function FestiveStar({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      focusable="false"
      data-testid="festive-star"
      className={cn(
        "pointer-events-none hidden size-4 flex-none text-gold christmas:block",
        className,
      )}
    >
      <path
        fill="currentColor"
        d="M12 2.5l2.76 5.6 6.18.9-4.47 4.36 1.05 6.15L12 16.6l-5.52 2.91 1.05-6.15L3.06 9l6.18-.9z"
      />
    </svg>
  );
}

/**
 * A Santa hat for a gold medal disc (the start page's "Time to refresh"). It
 * sits straight on the disc: a rounded fur band a little wider than the disc's
 * top, a full red cap rising from it whose tip falls to the right, and the
 * pompom. The viewBox is 40 × 30 with the disc's top at y 18, so the wrapper
 * places it with `-top-[18px] left-0 h-[30px] w-10` over the 40px disc.
 */
export function SantaHat({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 40 30"
      aria-hidden="true"
      focusable="false"
      data-testid="santa-hat"
      className={cn(
        "pointer-events-none absolute hidden overflow-visible christmas:block",
        className,
      )}
    >
      <path
        d="M8.5 17C8.5 8.6 13.6 3.2 20.6 3.2c6 0 10.8 3 14.2 8l-3.4 2.2c-1-1.5-2.3-2.5-3.6-2.8 1.8 1.7 3.2 3.8 3.7 6.4z"
        className="fill-festive-berry"
      />
      <path
        d="M8.5 17C8.5 8.6 13.6 3.2 20.6 3.2 16 5.4 13.4 10 13.2 17z"
        className="fill-black/15"
      />
      <rect
        x="6.5"
        y="15.2"
        width="27"
        height="7.4"
        rx="3.7"
        className="fill-festive-snow stroke-black/10"
        strokeWidth=".7"
      />
      <circle
        cx="34.6"
        cy="12.4"
        r="3.6"
        className="fill-festive-snow stroke-black/10"
        strokeWidth=".7"
      />
    </svg>
  );
}

/** A holly cluster: two leaves and three berries. */
function HollyCluster({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 30 16"
      aria-hidden="true"
      focusable="false"
      className={cn("pointer-events-none absolute", className)}
    >
      <path
        d="M14 9L9.6 6.2 7.4 7.6 6.6 5.2 3.8 5.6 4.6 3.2 1.4 2.4 5.2.8 7.4 2.4 9.2.6 10.6 3.4 13 3.2z"
        className="fill-festive-pine-deep"
      />
      <path
        d="M16 9l4.4-2.8 2.2 1.4.8-2.4 2.8.4-.8-2.4 3.2-.8L25 .8 22.8 2.4 21 .6l-1.4 2.8-2.4-.2z"
        className="fill-festive-pine"
      />
      <circle cx="12.4" cy="10.6" r="2.6" className="fill-festive-berry" />
      <circle cx="17.6" cy="10.6" r="2.6" className="fill-festive-berry" />
      <circle cx="15" cy="13.2" r="2.6" className="fill-festive-berry" />
      <circle cx="11.6" cy="9.8" r=".8" className="fill-white/60" />
      <circle cx="16.8" cy="9.8" r=".8" className="fill-white/60" />
    </svg>
  );
}

/**
 * The holly on the code field's garland (app/code-entry.tsx; the ring itself is
 * the `.festive-garland` wrapper in festive.css). Both clusters stand upright
 * with their berries on the ring's line: one on the upper left and one at the
 * lower right end, tipped a little to the right. The field's wrapper positions them (`relative`).
 */
export function Garland() {
  return (
    <span
      aria-hidden="true"
      data-testid="garland"
      className="pointer-events-none hidden christmas:contents"
    >
      <HollyCluster className="-top-[19px] left-3 h-7 w-13" />
      <HollyCluster className="-right-4 -bottom-px h-7 w-13 rotate-[18deg]" />
    </span>
  );
}

/** A round cookie with chips — the Advent cookie jar (stroke style of components/icons.tsx). */
export function CookieIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M8.5 9h.01M14.5 8h.01M15.5 13.5h.01M10 15.5h.01M12 11.5h.01" />
    </svg>
  );
}
