import { randomUUID } from "node:crypto";
import { type APIRequestContext, expect, test } from "@playwright/test";
import { mintSessionToken } from "./api-auth.utils";

// The gate of every bearer route over real HTTP. Each route is listed in the
// `matcher` in `proxy.ts` so the cookie gate skips it and the route's own gate
// answers instead. An edit dropping an exclusion from that regex would turn the
// expected 401 into a 302 to the sign-in page; the route unit tests cannot see
// that, because they call the handler in-process.
//
// Table-driven on purpose: adding a bearer route is one row, and the row is
// what proves its exclusion (AGENTS.md: a bearer endpoint = gate + path-bounded
// exclusion + docs entry).
//
// Everything here fails INSIDE the gate, before any store, LLM or blob call.
// The bearer token is a real better-auth session token minted straight into
// `novedu_session` (api-auth.utils.ts); there is no test seam on this channel.
// The successful `/api/me` identity and the garbage and expired tokens are in
// api-me.spec.ts.

// No cookies: these must succeed or fail on the bearer credential ALONE. With a
// session cookie present, a matcher regression would be invisible; with an empty
// storage state it turns the expected 401 into a sign-in redirect.
test.use({ storageState: { cookies: [], origins: [] } });

// A syntactically valid id; the gate fires before it is ever looked up.
const SOME_UUID = "00000000-0000-0000-0000-000000000000";
// A byte-valid multipart file; the upload route rejects before reading it.
const TINY_FILE = { name: "probe.png", mimeType: "image/png", buffer: Buffer.from([0]) };

type Method = "get" | "post" | "put";
type RequestOptions = Parameters<APIRequestContext["fetch"]>[1];

// `teacherOnly` routes go through `requireBearerTeacher`, so a valid
// non-teacher token gets 403. `/api/me` is open to any signed-in user.
const BEARER_ROUTES: {
  method: Method;
  path: string;
  teacherOnly: boolean;
  options?: RequestOptions;
}[] = [
  { method: "get", path: "/api/coding/activities", teacherOnly: false },
  { method: "post", path: "/api/coding/activities", teacherOnly: false },
  { method: "get", path: "/api/me", teacherOnly: false },
  { method: "get", path: "/api/codes", teacherOnly: true },
  {
    method: "post",
    path: "/api/codes",
    teacherOnly: true,
    options: { data: { module: "tutor", fileUrl: "https://example.com/t.yaml" } },
  },
  // The conversation export rides the same `api/codes(?:/|$)` exclusion; this
  // row keeps a sub-path from ever falling back to the session gate.
  { method: "get", path: "/api/codes/x/conversations", teacherOnly: true },
  // Generating audio costs money, so the student's 403 matters here.
  { method: "get", path: "/api/codes/x/generate-audio", teacherOnly: true },
  {
    method: "post",
    path: "/api/codes/x/generate-audio",
    teacherOnly: true,
    options: { data: { question: "x" } },
  },
  // Uploaded YAML is teacher-only, reads included (docs/files.md).
  { method: "get", path: "/api/files", teacherOnly: true },
  { method: "get", path: "/api/files/e2e-api-gate-probe", teacherOnly: true },
  {
    method: "put",
    path: "/api/files/e2e-api-gate-probe",
    teacherOnly: true,
    options: { data: { kind: "fragment", content: "id: x\n" } },
  },
  { method: "get", path: "/api/images", teacherOnly: true },
  {
    method: "post",
    path: "/api/images/e2e-api-gate-probe",
    teacherOnly: true,
    options: { multipart: { file: TINY_FILE, mime: "image/png" } },
  },
  { method: "get", path: "/api/reports", teacherOnly: true },
  { method: "get", path: `/api/reports/${SOME_UUID}`, teacherOnly: true },
  {
    method: "post",
    path: "/api/reports/resolve",
    teacherOnly: true,
    options: { data: { ids: [SOME_UUID] } },
  },
  // The eval routes: stateless, one request = one LLM call; the CLI is the only
  // real caller (docs/cli-eval.md).
  {
    method: "post",
    path: "/api/eval/grade",
    teacherOnly: true,
    options: { data: { subject: "x", systemPrompt: "x" } },
  },
  {
    method: "post",
    path: "/api/eval/judge",
    teacherOnly: true,
    options: { data: { subject: "x", systemPrompt: "x", criteria: ["x"] } },
  },
  {
    method: "post",
    path: "/api/eval/respond",
    teacherOnly: true,
    options: { data: { systemPrompt: "x", messages: [] } },
  },
];

for (const { method, path, teacherOnly, options } of BEARER_ROUTES) {
  const label = `${method.toUpperCase()} ${path}`;

  test(`bare ${label} → 401 from the route, not a sign-in redirect`, async ({ request }) => {
    const response = await request.fetch(path, { ...options, method, maxRedirects: 0 });

    expect(response.status()).toBe(401);
    // The bearer channel's marker. A sign-in redirect would be a 3xx with a
    // `location` instead, which is exactly the regression this guards.
    expect(response.headers()["www-authenticate"]).toBe("Bearer");
    expect(response.headers()).not.toHaveProperty("location");
    // { message } is the ONE failure key on the bearer channel (docs/api.md).
    expect(await response.json()).toEqual({ message: "Unauthorized" });
  });

  if (teacherOnly) {
    test(`valid non-teacher token → 403 on ${label}`, async ({ request }) => {
      const response = await request.fetch(path, {
        ...options,
        method,
        headers: { authorization: `Bearer ${await mintSessionToken()}` },
      });

      expect(response.status()).toBe(403);
    });
  }
}

// The opposite shape: `/api/image-content/<id>` is a cookie-session route with
// NO proxy exclusion (docs/images.md), so a bare request is bounced to /sign-in
// exactly like any page.
test("bare GET /api/image-content/<id> → redirected to /sign-in (cookie gate, no exclusion)", async ({
  request,
}) => {
  const response = await request.get(`/api/image-content/${randomUUID()}`, { maxRedirects: 0 });
  expect(response.status()).toBeGreaterThanOrEqual(300);
  expect(response.status()).toBeLessThan(400);
  expect(response.headers().location).toContain("/sign-in");
});

// The PUBLIC, non-Entra coding routes (AGENTS.md lists them as the one such
// surface). They authenticate with a per-user API key,
// so their rejection is OpenAI-shaped rather than WWW-Authenticate — but the
// "not a sign-in redirect" property is identical, and it is the whole reason
// they carry their own exclusion.
const CODING_ROUTES = [
  { method: "post" as const, path: "/api/coding/v1/chat/completions" },
  { method: "get" as const, path: "/api/coding/v1/models" },
];

for (const { method, path } of CODING_ROUTES) {
  test(`bare ${method.toUpperCase()} ${path} → OpenAI-shaped 401, not a sign-in redirect`, async ({
    request,
  }) => {
    const response = await request[method](path, { maxRedirects: 0 });

    expect(response.status()).toBe(401);
    expect(response.headers()).not.toHaveProperty("location");
    expect(await response.json()).toMatchObject({
      error: { code: "invalid_api_key", type: "invalid_request_error" },
    });
  });
}

// The cheap key check must not be an oracle the expensive one is not: both
// routes reject through the same `lib/coding-http.ts` helper, so a caller
// cannot tell them apart. Asserted on the no-credential path, which returns
// before `lookupCodingKey` touches the database — keeping this hermetic.
test("both coding routes reject an absent key byte-identically", async ({ request }) => {
  const completions = await request.post("/api/coding/v1/chat/completions", { maxRedirects: 0 });
  const models = await request.get("/api/coding/v1/models", { maxRedirects: 0 });

  expect(completions.status()).toBe(models.status());
  expect(await completions.text()).toBe(await models.text());
});

// A non-Bearer scheme is rejected by the same path as no header at all, so it
// also never reaches the store. Proves the gate keys on the scheme, not merely
// on the header's presence.
test("a non-Bearer authorization scheme is rejected like no key at all", async ({ request }) => {
  const response = await request.get("/api/coding/v1/models", {
    headers: { authorization: "Basic ZTJlOnRlc3Q=" },
    maxRedirects: 0,
  });

  expect(response.status()).toBe(401);
  expect(await response.json()).toMatchObject({ error: { code: "invalid_api_key" } });
});
