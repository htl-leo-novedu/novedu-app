"use client";

import dynamic from "next/dynamic";

// Physics, shell, terminal and editor need a browser and weigh a few megabytes, so they
// load only here, on a robot page.
export const RobotLoader = dynamic(() => import("./robot-screen"), {
  ssr: false,
  loading: () => <p className="m-auto text-foreground/70">Starting the robot…</p>,
});
