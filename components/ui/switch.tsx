import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

// An on/off switch (`role="switch"`) for a setting that applies at once (the
// Settings page). The caller labels it (`aria-labelledby`/`aria-describedby`) and
// owns the state; `disabled` while a save is in flight shows the wait cursor.
export function Switch({
  checked,
  className,
  ...props
}: Omit<ComponentProps<"button">, "role" | "type"> & { checked: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      className={cn(
        "relative mt-0.5 inline-flex h-6 w-11 flex-none cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-wait",
        checked ? "bg-foreground" : "bg-foreground/20",
        className,
      )}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          "inline-block size-5 rounded-full bg-background shadow-sm transition-transform",
          checked ? "translate-x-5.5" : "translate-x-0.5",
        )}
      />
    </button>
  );
}
