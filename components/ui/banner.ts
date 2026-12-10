import { cva } from "class-variance-authority";

// An inline banner: a bordered, padded strip of small text inside a page's flow.
// `warning` is the amber tint for something the reader should act on or keep in
// mind (the diagnostics telemetry and youth protection warnings, the teachers'
// start-page youth protection warning); `neutral` is a quiet card-coloured note;
// `destructive` is a failure the reader may retry (the new chat's error line).
// Consumed via cn() for layout deltas.
export const bannerVariants = cva("rounded-lg border px-4 py-3 text-sm", {
  variants: {
    tone: {
      neutral: "border-foreground/15 bg-card",
      destructive: "border-destructive/45 bg-destructive/10",
      warning:
        "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/50 dark:text-amber-200",
    },
  },
  defaultVariants: { tone: "neutral" },
});
