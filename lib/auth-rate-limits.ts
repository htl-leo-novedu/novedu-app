import type { BetterAuthOptions } from "better-auth";

// better-auth throttles per (client IP, path), in production only. Its defaults do
// not fit a school, where a whole class shares one public IP:
//
//  - `/sign-in/*` allows 3 requests per 10 s. No password is guessable there:
//    Microsoft checks it in an Entra build, and a demo build's is public. The cap
//    only bounds the work a flood can cause. The window stays short because a
//    class clicking "try again" never lets it pass quietly: a longer one would
//    keep everyone locked out while they retry.
//  - A waiting CLI or Pi sign-in polls every 5 s. The counter resets only after a
//    full window WITHOUT a request, so a class that is waiting together never
//    resets it and reaches the general 100 within seconds. The cap has to hold for
//    the whole wait: 30 clients need 360 requests a minute. Device codes are long,
//    random and single-use, so polling faster guesses nothing.

const POLLING = { window: 10, max: 10_000 };

/** The rate limits of both build modes. Everything unlisted keeps better-auth's defaults. */
export const authRateLimit = {
  customRules: {
    "/sign-in/*": { window: 10, max: 100 },
    "/device/token": POLLING,
    "/device/pi-token": POLLING,
  },
} satisfies BetterAuthOptions["rateLimit"];
