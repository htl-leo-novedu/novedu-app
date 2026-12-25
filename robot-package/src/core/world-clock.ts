// The robot's time. It passes in fixed steps, and only when `advance` is called: the page
// calls it with the real time that went by, the simulator and tests with as much as they like.

import { STEP_SECONDS } from "./robot";

/** A hidden tab gets few ticks; it catches up, at most this much at once. */
const MAX_OWED_SECONDS = 120;

export class WorldClock {
  /** Simulated seconds since the start. */
  now = 0;
  private owed = 0;
  private sleepers: { until: number; wake: () => void }[] = [];
  private readonly step: () => void;

  /** `step` moves the world on by STEP_SECONDS. */
  constructor(step: () => void) {
    this.step = step;
  }

  advance(seconds: number) {
    this.owed = Math.min(MAX_OWED_SECONDS, this.owed + seconds);
    while (this.owed >= STEP_SECONDS) {
      this.owed -= STEP_SECONDS;
      this.now += STEP_SECONDS;
      const due = this.sleepers.filter((sleeper) => sleeper.until <= this.now);
      if (due.length > 0) {
        this.sleepers = this.sleepers.filter((sleeper) => sleeper.until > this.now);
        for (const sleeper of due) sleeper.wake();
      }
      this.step();
    }
  }

  /** Waits in simulated time; 0 waits for the next step of the world. */
  sleep(seconds: number): Promise<void> {
    return new Promise((wake) => {
      this.sleepers.push({ until: this.now + seconds, wake });
    });
  }
}

/** Seconds as `2:05`. */
export function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}
