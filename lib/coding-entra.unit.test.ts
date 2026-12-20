import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { getDb } from "@/lib/db";
import { authAccounts } from "@/lib/db/auth-schema";
import { codingKeys } from "@/lib/db/schema";
import { seedCode, seedUser } from "@/tests/db-fixtures";
import { setupTestDb } from "@/tests/test-db";

// The playground's Entra token against the real route, the real auth instance and
// the in-memory database. Only Entra's key endpoint is fake: it serves a local key.
vi.mock("server-only", () => ({}));

const TENANT = "school-tenant";
const NOVEDU = "novedu-client";
const PLAYGROUND = "35291812-866e-4a08-8f6f-bba2d8bf8f57";
const KEYS_URL = `https://login.microsoftonline.com/${TENANT}/discovery/v2.0/keys`;
const PATH = "http://localhost/api/coding/activities";

const db = setupTestDb();
const school = await generateKeyPair("RS256");
const stranger = await generateKeyPair("RS256");
const jwks = { keys: [{ ...(await exportJWK(school.publicKey)), kid: "school", alg: "RS256" }] };

let route: typeof import("@/app/api/coding/activities/route");
let reportsRoute: typeof import("@/app/api/reports/route");
let auth: typeof import("@/auth").auth;

function stubSettings() {
  vi.stubEnv("AUTH_SECRET", "unit-test-secret");
  vi.stubEnv("AZURE_TENANT_ID", TENANT);
  vi.stubEnv("AZURE_CLIENT_ID", NOVEDU);
  vi.stubEnv("AZURE_CLIENT_SECRET", "secret");
  vi.stubEnv("TEACHER_GROUP_ID", "teachers");
}

beforeAll(async () => {
  // auth.ts reads its settings and the database at import.
  stubSettings();
  route = await import("@/app/api/coding/activities/route");
  reportsRoute = await import("@/app/api/reports/route");
  ({ auth } = await import("@/auth"));
});

let entraUp: boolean;

beforeEach(async () => {
  stubSettings();
  entraUp = true;
  vi.stubGlobal("fetch", async (url: string | URL) => {
    if (entraUp && String(url) === KEYS_URL) return Response.json(jwks);
    throw new TypeError("fetch failed");
  });
  await seedUser("novedu-anna", { isTeacher: true });
  await getDb().insert(authAccounts).values({
    id: "account-1",
    providerId: "microsoft",
    accountId: "oid-anna",
    userId: "novedu-anna",
    updatedAt: new Date(),
  });
});

/** A token as the playground's server gets it; `claims` overrides single claims. */
function token(claims: Record<string, unknown> = {}, key = school.privateKey) {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    ver: "2.0",
    iss: `https://login.microsoftonline.com/${TENANT}/v2.0`,
    tid: TENANT,
    aud: NOVEDU,
    azp: PLAYGROUND,
    scp: "coding.access",
    sub: "pairwise-subject",
    oid: "oid-anna",
    iat: now,
    exp: now + 3600,
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256", kid: "school" })
    .sign(key);
}

const bearer = (value: string) => ({ authorization: `Bearer ${value}` });
const list = async (value: string) => route.GET(new Request(PATH, { headers: bearer(value) }));

describe("the playground's Entra token on /api/coding/activities", () => {
  it("lists the activities of the user behind the oid", async () => {
    await seedCode({ code: "arrays", module: "coding" });
    await getDb()
      .insert(codingKeys)
      .values({ code: "arrays", userId: "novedu-anna", apiKey: "key-anna", createdAt: new Date() });

    const response = await list(await token());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject([{ code: "arrays", apiKey: "key-anna" }]);
  });

  it("requests a key with POST", async () => {
    await seedCode({ code: "arrays", module: "coding" });
    const response = await route.POST(
      new Request(PATH, {
        method: "POST",
        headers: bearer(await token()),
        body: JSON.stringify({ code: "arrays" }),
      }),
    );

    expect(response.status).toBe(200);
    expect(await db.query("SELECT code, user_id FROM novedu_coding_keys")).toEqual([
      { code: "arrays", user_id: "novedu-anna" },
    ]);
  });

  it.each([
    ["another audience", { aud: "another-app" }],
    ["another client", { azp: "another-app" }],
    ["no scope", { scp: undefined }],
    ["another scope", { scp: "coding.access.all cli.access" }],
    ["another tenant", { iss: "https://login.microsoftonline.com/elsewhere/v2.0" }],
    ["an expired token", { exp: 1 }],
    ["no expiry", { exp: undefined }],
  ])("answers 401 for %s", async (_label, claims) => {
    expect((await list(await token(claims))).status).toBe(401);
  });

  it("answers 401 for a token signed with another key", async () => {
    expect((await list(await token({}, stranger.privateKey))).status).toBe(401);
  });

  it("answers 403 without a Novedu user, whatever the e-mail, and creates none", async () => {
    const response = await list(await token({ oid: "oid-new", email: "novedu-anna@example.test" }));

    expect(response.status).toBe(403);
    expect(await db.query("SELECT id FROM novedu_user")).toEqual([{ id: "novedu-anna" }]);
  });

  it("answers 503 while the database is down", async () => {
    const value = await token();
    db.breakConnection();
    expect((await list(value)).status).toBe(503);
  });

  it("answers 503 while Entra's keys cannot be loaded", async () => {
    // Past the lifetime of the keys an earlier test has loaded.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() + 60 * 60 * 1000);
    try {
      entraUp = false;
      expect((await list(await token())).status).toBe(503);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is refused by a demo build", async () => {
    vi.stubEnv("NOVEDU_AUTH_MODE", "demo");
    expect((await list(await token())).status).toBe(401);
  });
});

describe("the same token elsewhere", () => {
  it("does not open a teacher route, even for a teacher", async () => {
    const request = new Request("http://localhost/api/reports", { headers: bearer(await token()) });
    expect((await reportsRoute.GET(request)).status).toBe(401);
  });

  // The token names Novedu as its audience, like an ID token does.
  it("cannot be traded for a Novedu session as an ID token", async () => {
    const response = await auth.handler(
      new Request("http://localhost/api/auth/sign-in/social", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ provider: "microsoft", idToken: { token: await token() } }),
      }),
    );

    expect(response.status).toBe(404);
    expect(await db.query("SELECT id FROM novedu_session")).toEqual([]);
  });
});
