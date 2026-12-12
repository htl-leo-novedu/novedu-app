import { beforeEach, describe, expect, it, vi } from "vitest";
import { issueCodingSession } from "@/lib/coding-session";
import { recordError } from "@/lib/telemetry";
import { GET, POST } from "./route";

const checkCode = vi.hoisted(() => vi.fn());
vi.mock("@/auth", () => ({ auth: {} }));
vi.mock("@/lib/code-store", () => ({ checkCode }));
vi.mock("@/lib/coding-key-store", () => ({
  listOwnCodingKeys: async () => [{ code: "arrays", apiKey: "personal-key" }],
  getOrCreateCodingKey: vi.fn(),
}));
vi.mock("@/lib/coding-fetch", () => ({ loadCoding: vi.fn() }));
vi.mock("@/lib/telemetry", () => ({ recordError: vi.fn() }));

describe.each(["GET", "POST"])("%s coding activities", (method) => {
  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "test-only-coding-issuer");
  });

  async function request(authenticated = true) {
    const headers = new Headers();
    if (authenticated) {
      const session = await issueCodingSession("student");
      headers.set("Authorization", `Bearer ${session.access_token}`);
    }
    const handler = method === "GET" ? GET : POST;
    return handler(
      new Request("http://localhost/api/coding/activities", {
        method,
        headers,
        body: method === "POST" ? JSON.stringify({ code: "arrays" }) : undefined,
      }),
    );
  }

  it("reports an unexpected failure once and returns a generic 503", async () => {
    const failure = new Error("unexpected lookup exception");
    checkCode.mockRejectedValueOnce(failure);
    const response = await request();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      message: "Coding activities temporarily unavailable.",
    });
    expect(recordError).toHaveBeenCalledExactlyOnceWith(failure, {
      "novedu.area": "api-coding-activities",
      method,
    });
  });

  it("does not report a store outage twice or return partial results", async () => {
    checkCode.mockResolvedValueOnce({ ok: false, reason: "lookup-failed" });
    expect((await request()).status).toBe(503);
    expect(recordError).not.toHaveBeenCalled();
  });

  it("does not report a missing session as a server error", async () => {
    expect((await request(false)).status).toBe(401);
    expect(recordError).not.toHaveBeenCalled();
  });
});
