// This module is server-only (it pulls in the auth instance); the node realm is
// the one it actually runs in.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The bearer gate over a stubbed `auth.api.getSession`: the auth instance itself
// needs a database and Entra credentials, so the session lookup is the seam.
// What is pinned here is everything AROUND it — the header parsing, the
// cookie-can-never-authenticate rule, and the mapping onto `BearerUser`.
vi.mock("@/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));

import { auth } from "@/auth";
import { ApiAuthError, requireBearerTeacher, requireBearerUser } from "@/lib/api-auth";
import { issueCodingSession } from "@/lib/coding-session";
import { bearerSession } from "@/tests/mock-auth-session";

const getSession = vi.mocked(auth.api.getSession);

function session({ isTeacher = false }: { isTeacher?: boolean } = {}) {
  return bearerSession({ id: "user-1", name: "Test User", isTeacher });
}

function request(headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/me", { headers });
}

async function expectRejection(promise: Promise<unknown>, status: 401 | 403): Promise<void> {
  const error = await promise.then(
    () => {
      throw new Error("expected the request to be rejected");
    },
    (e) => e,
  );
  expect(error).toBeInstanceOf(ApiAuthError);
  expect((error as ApiAuthError).status).toBe(status);
}

beforeEach(() => {
  getSession.mockReset();
  getSession.mockResolvedValue(null);
});

describe("requireBearerUser", () => {
  it("returns the caller for a token that resolves to a session", async () => {
    getSession.mockResolvedValue(session());

    const user = await requireBearerUser(request({ authorization: "Bearer session-token" }));

    expect(user).toEqual({ userId: "user-1", name: "Test User", isTeacher: false });
  });

  it("carries the teacher flag from the session user", async () => {
    getSession.mockResolvedValue(session({ isTeacher: true }));

    const user = await requireBearerUser(request({ authorization: "Bearer session-token" }));

    expect(user.isTeacher).toBe(true);
  });

  it("rejects a missing Authorization header with 401 without asking for a session", async () => {
    await expectRejection(requireBearerUser(request()), 401);
    expect(getSession).not.toHaveBeenCalled();
  });

  it.each([
    ["a non-bearer scheme", "Basic dXNlcjpwdw=="],
    ["a bearer header without a token", "Bearer "],
  ])("rejects %s with 401 without asking for a session", async (_label, header) => {
    await expectRejection(requireBearerUser(request({ authorization: header })), 401);
    expect(getSession).not.toHaveBeenCalled();
  });

  it("rejects a token that matches no live session with 401", async () => {
    await expectRejection(
      requireBearerUser(request({ authorization: "Bearer stale-or-garbage" })),
      401,
    );
    expect(getSession).toHaveBeenCalledOnce();
  });

  it("rejects a cookie-only request with 401 and never looks up a session", async () => {
    // The CSRF shape: a signed-in teacher's browser is made to call an API
    // route. It carries a cookie but no bearer, and must not authenticate.
    getSession.mockResolvedValue(session({ isTeacher: true }));

    await expectRejection(
      requireBearerUser(request({ cookie: "novedu.session_token=tok.sig" })),
      401,
    );
    expect(getSession).not.toHaveBeenCalled();
  });

  it("forwards ONLY the authorization header, never the request's cookie", async () => {
    getSession.mockResolvedValue(session());

    await requireBearerUser(
      request({
        authorization: "Bearer session-token",
        cookie: "novedu.session_token=someone-elses.sig",
      }),
    );

    const forwarded = getSession.mock.calls[0]?.[0]?.headers as Headers;
    expect(forwarded.get("authorization")).toBe("Bearer session-token");
    expect(forwarded.get("cookie")).toBeNull();
    expect([...forwarded.keys()]).toEqual(["authorization"]);
  });
});

describe("Coding credentials", () => {
  const path = "/api/coding/activities";
  function resolve(token: string, method = "GET", pathname = path) {
    return requireBearerUser(
      new Request(`https://school.example${pathname}`, {
        method,
        headers: { authorization: `Bearer ${token}` },
      }),
      "coding",
    );
  }

  beforeEach(() => {
    vi.stubEnv("AUTH_SECRET", "test-only-coding-issuer");
    // An Entra build always has these; lib/coding-entra.unit.test.ts covers Entra's tokens.
    vi.stubEnv("AZURE_TENANT_ID", "tenant");
    vi.stubEnv("AZURE_CLIENT_ID", "client");
    // Even a working teacher session must never be a fallback for this gate.
    getSession.mockResolvedValue(session({ isTeacher: true }));
  });
  afterEach(() => {
    vi.useRealTimers();
    expect(getSession).not.toHaveBeenCalled();
  });

  it.each(["GET", "POST"])("returns only an identity for %s", async (method) => {
    const token = await issueCodingSession("teacher");
    await expect(resolve(token.access_token, method)).resolves.toEqual({ userId: "teacher" });
  });

  it.each([
    ["DELETE", path],
    ["GET", `${path}/other`],
    ["POST", "/api/coding/v1/chat/completions"],
    ["GET", "/api/me"],
  ])("rejects accidental opt-in on %s %s", async (method, url) => {
    const token = await issueCodingSession("student");
    await expectRejection(resolve(token.access_token, method, url), 401);
  });

  it("rejects full sessions and modified or foreign credentials", async () => {
    const { access_token: token } = await issueCodingSession("student");
    await expectRejection(resolve("session-token"), 401);
    const tag = token.lastIndexOf(".") + 1;
    const changed = token.slice(0, tag) + (token[tag] === "a" ? "b" : "a") + token.slice(tag + 1);
    await expectRejection(resolve(changed), 401);
    vi.stubEnv("AUTH_SECRET", "another-school");
    await expectRejection(resolve(token), 401);
  });

  it("expires at the advertised deadline even after recent use", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const start = Date.UTC(2026, 0, 1);
    vi.setSystemTime(start);
    const token = await issueCodingSession("student");
    const expiry = start + token.expires_in * 1000;
    vi.setSystemTime(expiry - 1);
    await expect(resolve(token.access_token)).resolves.toEqual({ userId: "student" });
    vi.setSystemTime(expiry);
    await expectRejection(resolve(token.access_token), 401);
  });
});

describe("requireBearerTeacher", () => {
  it("returns the user for a teacher session", async () => {
    getSession.mockResolvedValue(session({ isTeacher: true }));

    const user = await requireBearerTeacher(request({ authorization: "Bearer session-token" }));

    expect(user.isTeacher).toBe(true);
  });

  it("rejects a valid non-teacher session with 403", async () => {
    getSession.mockResolvedValue(session());

    await expectRejection(
      requireBearerTeacher(request({ authorization: "Bearer session-token" })),
      403,
    );
  });

  it("rejects an unusable token with 401 (not 403)", async () => {
    await expectRejection(requireBearerTeacher(request({ authorization: "Bearer nope" })), 401);
  });
});
