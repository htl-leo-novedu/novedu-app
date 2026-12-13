"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { iconButtonVariants } from "@/components/ui/icon-button";
import { MENU_ITEM, MENU_PANEL } from "@/components/ui/menu";
import { BRAND } from "@/lib/brand";
import { TEACHER_GUIDE_URL } from "@/lib/teacher-guide";
import { cn } from "@/lib/utils";
import { FestiveStar } from "./festive/decor";
import { rememberedListHref } from "./list-filter-memory";
import { usePopover } from "./use-popover";

// Single source of truth for both the burger menu items and the per-route page
// heading shown after the brand in the status bar. Teacher-only items are hidden
// from the menu for non-teachers (the pages themselves enforce the rule
// server-side; this is just honest navigation).
const NAV_ITEMS = [
  // The start page: the student home or the teacher dashboard, by effective role — "Home" for both.
  { href: "/", label: "Home", heading: "Home", teacherOnly: false },
  {
    href: "/codes",
    label: "Codes",
    heading: "Codes",
    teacherOnly: true,
  },
  { href: "/reports", label: "Reports", heading: "Reports", teacherOnly: true },
  { href: "/files", label: "YAML Files", heading: "YAML Files", teacherOnly: true },
  { href: "/images", label: "Images", heading: "Images", teacherOnly: true },
  { href: "/usage", label: "Usage", heading: "Usage Dashboard", teacherOnly: true },
  { href: "/health", label: "Health", heading: "Health", teacherOnly: true },
  { href: "/diagnostics", label: "Diagnostics", heading: "LLM Diagnostics", teacherOnly: true },
  {
    href: TEACHER_GUIDE_URL,
    label: "Teacher Guide",
    heading: "Teacher Guide",
    teacherOnly: false,
  },
] as const;

// Dynamic routes have no fixed NAV_ITEMS entry, but they still need a status-bar
// heading (the pages themselves render no title — the bar is the single source).
// Matched on the path shape: the code carries no title we know client-side, so a
// static heading per route is shown.
function dynamicHeading(pathname: string): string | undefined {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] === "codes" && segments.length >= 2) {
    // /codes/new              → create
    // /codes/edit/<code>      → edit
    // /codes/<code>           → stats
    // /codes/<code>/c/<thread> → a single conversation
    if (segments[1] === "new") return "New Code";
    if (segments[1] === "edit") return "Edit Code";
    return segments[2] === "c" ? "Conversation" : "Code Stats";
  }
  if (segments[0] === "files") {
    // /files/new            → create
    // /files/preview        → a quiz's questions as students see them
    // /files/edit/<name…>   → edit (needs the name segment; bare /files/edit
    //                          is not a real page, so it gets no special heading)
    if (segments[1] === "new") return "New YAML File";
    if (segments[1] === "preview") return "Preview Quiz Questions";
    if (segments[1] === "edit" && segments.length >= 3) return "Edit YAML File";
  }
  if (segments[0] === "images" && segments[1] === "new") return "New Image";
  if (pathname === "/media") return "My Media";
  // Reached from the user menu, not from this one.
  if (pathname === "/settings") return "Settings";
  return undefined;
}

export function NavMenu({ isTeacher }: { isTeacher: boolean }) {
  const pathname = usePathname();
  const { open, setOpen, ref } = usePopover<HTMLDivElement>();
  const items = NAV_ITEMS.filter((item) => isTeacher || !item.teacherOnly);
  // A list route the teacher left filtered is reopened with that filter — the
  // whole point of the memory (`components/list-filter-memory.ts`). Resolved when
  // the menu OPENS rather than on render: the panel does not exist until then, so
  // the values can never be stale and there is no hydration mismatch to manage.
  const [hrefs, setHrefs] = useState<Record<string, string>>({});
  // Heading lookup spans ALL items so a directly-opened URL still gets a title;
  // dynamic routes (the stats/conversation pages) fall back to a path-shape match.
  const heading =
    NAV_ITEMS.find((item) => item.href === pathname)?.heading ?? dynamicHeading(pathname);
  const title = heading ? `${BRAND} / ${heading}` : BRAND;

  return (
    <div className="relative flex min-w-0 items-center gap-3" ref={ref}>
      <button
        type="button"
        // The icon-button recipe (incl. its focus ring) in the burger's layout:
        // a column of three bars instead of a centered svg.
        className={cn(
          iconButtonVariants(),
          "flex-col gap-1 rounded-lg border-foreground/15 bg-background p-2 not-disabled:hover:bg-background/85",
        )}
        aria-label="Open navigation menu"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => {
          if (!open) {
            setHrefs(
              Object.fromEntries(items.map((item) => [item.href, rememberedListHref(item.href)])),
            );
          }
          setOpen((value) => !value);
        }}
      >
        <span className="block h-0.5 w-full rounded-full bg-foreground" />
        <span className="block h-0.5 w-full rounded-full bg-foreground" />
        <span className="block h-0.5 w-full rounded-full bg-foreground" />
      </button>
      <FestiveStar className="-mr-1" />
      <span className="min-w-0 overflow-hidden font-semibold text-ellipsis whitespace-nowrap">
        {title}
      </span>
      {open && (
        <nav className={cn(MENU_PANEL, "left-0 min-w-44")} aria-label="Primary">
          <ul>
            {items.map((item) => (
              <li key={item.href}>
                {item.href === TEACHER_GUIDE_URL ? (
                  // The guide is a separate site with no navigation back into the
                  // app — so it gets its own tab and the teacher returns by
                  // closing it.
                  <a
                    href={item.href}
                    target="_blank"
                    rel="noopener"
                    aria-label={`${item.label} (opens in a new tab)`}
                    className={MENU_ITEM}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    href={hrefs[item.href] ?? item.href}
                    aria-current={item.href === pathname ? "page" : undefined}
                    className={cn(
                      MENU_ITEM,
                      item.href === pathname && "bg-foreground/5 font-semibold",
                    )}
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}
