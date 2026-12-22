"use client";

import { useEffect, useState } from "react";
import { RibbonFrame } from "@/components/ribbon-frame";
import { TEACHER_GUIDE_URL } from "@/lib/teacher-guide";

// A coloured ribbon under the status bar that marks DEV and a local server, so
// nobody works there by mistake. PROD shows none. The environment is
// read from the browser's own hostname — the server renders nothing and the
// ribbon appears after hydration. The "X" hides it for the rest of the tab's
// session; the root layout persists across client navigations, so it never
// re-appears while someone works. A demo build renders components/demo-ribbon.tsx
// instead (app/layout.tsx).

export type AppEnvironment = "local" | "dev";

export function environmentForHost(hostname: string): AppEnvironment | null {
  switch (hostname.toLowerCase()) {
    case "localhost":
    case "127.0.0.1":
    case "[::1]":
      return "local";
    case "dev.novedu.at":
      return "dev";
    default:
      return null;
  }
}

const RIBBONS: Record<
  AppEnvironment,
  { label: string; className: string; message: string; link?: { href: string; text: string } }
> = {
  local: {
    label: "LOCAL",
    className: "bg-violet-700 text-white",
    message: "You are working in a local development environment on this computer.",
  },
  dev: {
    label: "DEV",
    className: "bg-amber-400 text-slate-900",
    message:
      "Development environment for trying new features and experimenting with activities, with no guarantee of availability or data. Use PROD for your classes.",
    link: {
      href: `${TEACHER_GUIDE_URL}/00-introduction/07-environments/`,
      text: "Learn more",
    },
  },
};

const DISMISSED_KEY = "novedu-env-ribbon-dismissed";

export function EnvironmentRibbon() {
  const [env, setEnv] = useState<AppEnvironment | null>(null);

  useEffect(() => {
    try {
      if (sessionStorage.getItem(DISMISSED_KEY)) return;
    } catch {
      // Storage blocked — show the ribbon; dismissal then lasts until the next load.
    }
    setEnv(environmentForHost(window.location.hostname));
  }, []);

  if (!env) return null;
  const ribbon = RIBBONS[env];

  function dismiss() {
    try {
      sessionStorage.setItem(DISMISSED_KEY, "1");
    } catch {
      // Storage blocked — hidden until the next full page load.
    }
    setEnv(null);
  }

  return (
    <RibbonFrame label={ribbon.label} className={ribbon.className} onDismiss={dismiss}>
      {ribbon.message}{" "}
      {ribbon.link && (
        // The guide is a static export with no way back into the app (as in
        // the nav menu), so it opens in its own tab.
        <a href={ribbon.link.href} target="_blank" rel="noopener" className="underline">
          {ribbon.link.text}
        </a>
      )}
    </RibbonFrame>
  );
}
