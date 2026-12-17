import { betterAuth } from "better-auth";
import { describe, expect, it } from "vitest";
import { authRateLimit } from "@/lib/auth-rate-limits";

// Against better-auth's real limiter, which answers before any route runs: so the
// instance needs no database, and any status but 429 means "let through".
const auth = betterAuth({
  baseURL: "http://localhost:3000",
  secret: "a-test-secret-that-is-long-enough-for-better-auth",
  rateLimit: { ...authRateLimit, enabled: true },
});

async function allowed(path: string, requests: number): Promise<number> {
  let passed = 0;
  for (let i = 0; i < requests; i++) {
    const response = await auth.handler(
      new Request(`http://localhost:3000/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "192.0.2.1" },
        body: "{}",
      }),
    );
    if (response.status !== 429) passed++;
  }
  return passed;
}

describe("authRateLimit", () => {
  it.each(["/sign-in/social", "/sign-in/email"])("lets a class through %s", async (path) => {
    expect(await allowed(path, 101)).toBe(100);
  });

  it.each(["/device/token", "/device/pi-token"])("lets a waiting class poll %s", async (path) => {
    // 30 clients, one poll every 5 s, for a minute.
    expect(await allowed(path, 360)).toBe(360);
  });
});
