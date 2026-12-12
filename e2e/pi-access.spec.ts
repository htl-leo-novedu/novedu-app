import { type APIRequestContext, expect, type Page, test } from "@playwright/test";
import { KEY_PATTERN } from "../lib/coding-key";
import { mintSessionToken } from "./api-auth.utils";
import { mintCode, purgeCodes, VALID_CODING_URL } from "./code.utils";
import { query } from "./db";
import { deletePrincipal, signInFreshStudent, signInFreshTeacher } from "./principal.utils";

// Only the approving browser gets a cookie. The independent request fixture
// acts as Pi, including on better-auth's own endpoints.
test.use({ storageState: { cookies: [], origins: [] } });
test.describe("Pi access", { tag: ["@live", "@live-db"] }, () => {
  const people: string[] = [];
  test.afterEach(async () => {
    for (const id of people.splice(0)) {
      await query("DELETE FROM novedu_coding_keys WHERE user_id = $1", [id]);
      await deletePrincipal(id);
    }
  });

  async function signIn(page: Page, teacher = false) {
    const signInFresh = teacher ? signInFreshTeacher : signInFreshStudent;
    const person = await signInFresh(page.context(), "Pi tester");
    people.push(person.id);
    return person.id;
  }

  test("a teacher's approval can only be redeemed once and only for coding", async ({
    page,
    request,
  }) => {
    const id = await signIn(page, true);
    const grant = await decide(request, page, "Approve");
    // Sharing the coding scope must never let a different client claim Pi's approval.
    const otherClient = await poll(request, { ...grant, client_id: "novedu-playground" });
    expect(otherClient.status()).toBe(400);
    for (const client_id of ["novedu-cli", "novedu-pi"]) {
      const wrong = await request.post("/api/auth/device/token", { data: { ...grant, client_id } });
      expect(wrong.status()).toBe(400);
    }
    const token = await redeem(request, grant);
    expect((await poll(request, grant)).status()).toBe(400);
    expect(await query("SELECT 1 FROM novedu_session WHERE user_id = $1", [id])).toHaveLength(1);
    expect(await list(request, token)).toHaveLength(0);
    await expectCodingOnly(request, token);

    const full = await mintSessionToken({ teacher: true });
    for (const method of ["GET", "POST"]) {
      expect((await request.fetch(path, { method, headers: bearer(full) })).status()).toBe(401);
    }
  });

  test("denial reaches the waiting client and consumes the request", async ({ page, request }) => {
    await signIn(page);
    const grant = await decide(request, page, "Deny");
    const denied = await poll(request, grant);
    expect(denied.status()).toBe(400);
    expect(await denied.json()).toMatchObject({ error: "access_denied" });
    expect(await (await poll(request, grant)).json()).toMatchObject({ error: "invalid_grant" });
  });

  test("promoting the approving student never widens the existing grant", async ({
    page,
    request,
  }) => {
    const id = await signIn(page);
    const token = await redeem(request, await decide(request, page, "Approve"));
    await query("UPDATE novedu_user SET is_teacher = true WHERE id = $1", [id]);
    await expectCodingOnly(request, token);
    expect(await list(request, token)).toHaveLength(0);
  });

  test("discovery is read-only and keys belong to the caller across Pi and web", async ({
    page,
    request,
  }) => {
    const shared = await coding();
    const personal = await coding();
    const aliceId = await signIn(page);
    const alice = await redeem(request, await decide(request, page, "Approve"));
    expect(await list(request, alice)).toHaveLength(0);
    expect(
      await query("SELECT 1 FROM novedu_coding_keys WHERE user_id = $1", [aliceId]),
    ).toHaveLength(0);
    const [first, again] = await Promise.all([
      enable(request, alice, shared),
      enable(request, alice, shared),
    ]);
    expect(first.apiKey === again.apiKey).toBe(true);
    await page.goto(`/${shared}`);
    await expect(page.getByText(`/novedu ${shared}`, { exact: true })).toBeVisible();
    await page.getByText("Connect a different coding tool").click();
    await expect(page.getByRole("button", { name: "Copy API key" })).toBeVisible();
    expect((await page.locator("body").textContent())?.includes(first.apiKey)).toBe(true);

    // Web first must work in the other direction as well.
    await page.goto(`/${personal}`);
    await expect(page.getByText(`/novedu ${personal}`, { exact: true })).toBeVisible();
    const fromWeb = (await list(request, alice)).find((item) => item.code === personal);
    expect(fromWeb && (await page.locator("body").textContent())?.includes(fromWeb.apiKey)).toBe(
      true,
    );

    await signIn(page);
    const bob = await redeem(request, await decide(request, page, "Approve"));
    expect(await list(request, bob)).toHaveLength(0);
    const second = await enable(request, bob, shared, aliceId);
    expect(second.apiKey === first.apiKey).toBe(false);
    const own = await list(request, bob);
    expect(own.map((item) => item.code)).toEqual([shared]);
    expect(own[0]?.apiKey === second.apiKey).toBe(true);
    expect(
      (await list(request, alice)).find((item) => item.code === shared)?.apiKey === first.apiKey,
    ).toBe(true);
    expect((await request.get(path, { headers: bearer(first.apiKey) })).status()).toBe(401);
  });

  test("discovery, activation and the next completion follow the live code window", async ({
    page,
    request,
  }) => {
    await signIn(page);
    const token = await redeem(request, await decide(request, page, "Approve"));
    const code = await coding();
    const { apiKey } = await enable(request, token, code);
    await query(
      "UPDATE novedu_codes SET valid_until = now() - interval '1 minute' WHERE code = $1",
      [code],
    );
    expect(await list(request, token)).toHaveLength(0);
    const completion = await request.post("/api/coding/v1/chat/completions", {
      headers: bearer(apiKey),
      data: { messages: [{ role: "user", content: "hello" }] },
    });
    expect(completion.status()).toBe(403);
    expect(completion.headers()["x-novedu-key"]).toBe("rejected");
    for (const unavailable of [code, await mintCode(), await coding(3600)]) {
      expect(
        (
          await request.post(path, { headers: bearer(token), data: { code: unavailable } })
        ).status(),
      ).toBe(404);
    }
    await query("UPDATE novedu_codes SET valid_until = NULL WHERE code = $1", [code]);
    expect((await list(request, token))[0]?.apiKey === apiKey).toBe(true);
    await purgeCodes([code]);
    expect(await list(request, token)).toHaveLength(0);
    expect((await request.post(path, { headers: bearer(token), data: { code } })).status()).toBe(
      404,
    );
  });
});

const path = "/api/coding/activities";
const coding = (startOffset?: number) =>
  mintCode({ module: "coding", file: VALID_CODING_URL, startOffset });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function decide(request: APIRequestContext, page: Page, decision: "Approve" | "Deny") {
  const client_id = "novedu-pi";
  const start = await request.post("/api/auth/device/code", { data: { client_id } });
  expect(start.status()).toBe(200);
  const { user_code, device_code } = await start.json();
  await page.goto(`/device?user_code=${user_code}`);
  await expect(page.getByText("Novedu for Pi", { exact: true })).toBeVisible();
  await expect(page.getByText(/Pi cannot manage your account/)).toBeVisible();
  await page.getByRole("button", { name: decision, exact: true }).click();
  await expect(
    page.getByRole("heading", { name: decision === "Approve" ? "Approved" : "Denied" }),
  ).toBeVisible();
  return { client_id, device_code, grant_type: "urn:ietf:params:oauth:grant-type:device_code" };
}

type Grant = Awaited<ReturnType<typeof decide>>;
const poll = (request: APIRequestContext, data: Grant) =>
  request.post("/api/auth/device/pi-token", { data });
async function redeem(request: APIRequestContext, grant: Grant): Promise<string> {
  const response = await poll(request, grant);
  expect(response.status()).toBe(200);
  expect(response.headers()["cache-control"]).toContain("no-store");
  expect("set-cookie" in response.headers()).toBe(false);
  return (await response.json()).access_token;
}

async function expectCodingOnly(request: APIRequestContext, token: string) {
  const headers = bearer(token);
  for (const url of [
    "/api/me",
    "/api/codes",
    "/api/reports",
    "/api/files",
    "/api/coding/v1/models",
  ]) {
    expect((await request.get(url, { headers })).status(), url).toBe(401);
  }
  const session = await request.get("/api/auth/get-session", { headers });
  expect(session.status()).toBe(200);
  expect((await session.json()) === null).toBe(true);
}

interface Entry {
  code: string;
  apiKey: string;
  title: string;
}
function checkEntry(entry: Entry) {
  expect(Object.keys(entry).sort()).toEqual([
    "apiKey",
    "code",
    "contextWindow",
    "maxTokens",
    "title",
  ]);
  expect(entry.title).toBe("Test Coding Buddy");
  expect(KEY_PATTERN.test(entry.apiKey)).toBe(true);
}
async function list(request: APIRequestContext, token: string): Promise<Entry[]> {
  const result = await request.get(path, { headers: bearer(token) });
  expect(result.status()).toBe(200);
  expect(result.headers()["cache-control"]).toContain("no-store");
  const entries: Entry[] = await result.json();
  entries.forEach(checkEntry);
  return entries;
}
async function enable(
  request: APIRequestContext,
  token: string,
  code: string,
  userId?: string,
): Promise<Entry> {
  const result = await request.post(path, { headers: bearer(token), data: { code, userId } });
  expect(result.status()).toBe(200);
  expect(result.headers()["cache-control"]).toContain("no-store");
  const entry = await result.json();
  checkEntry(entry);
  expect(entry.code).toBe(code);
  return entry;
}
