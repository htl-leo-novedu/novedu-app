import { afterEach, expect, it, vi } from "vitest";
import { activities, activityCode, login, serverOrigin } from "./client";

const school = "https://school.example";

it("resolves the server in CLI order and normalizes origins", () => {
  vi.stubEnv("NOVEDU_SERVER", undefined);
  expect(serverOrigin()).toBe("https://app.novedu.at");
  vi.stubEnv("NOVEDU_SERVER", "https://SCHOOL.example:443/");
  expect(serverOrigin()).toBe(school);
  expect(serverOrigin("http://localhost:3000/")).toBe("http://localhost:3000");
});

it.each([
  true,
  "",
  "invalid",
  "http://school.example",
  "https://user@school.example",
  `${school}/class`,
  `${school}?x=1`,
  `${school}#code`,
])("rejects an invalid explicit server (%s) instead of falling back", (flag) => {
  vi.stubEnv("NOVEDU_SERVER", school);
  expect(() => serverOrigin(flag)).toThrow(/--server/);
});

it("accepts bare codes and same-server links", () => {
  expect(activityCode(" CS-Arrays ", school)).toBe("cs-arrays");
  expect(activityCode(`${school}/CS-Arrays/`, school)).toBe("cs-arrays");
});

it.each([
  "https://",
  "https://other.example/arrays",
  "https://user@school.example/arrays",
  `${school}/arrays?x=1`,
  `${school}/codes/arrays`,
  "not a code",
])("rejects malformed or foreign activity input (%s)", (input) => {
  expect(activityCode(input, school)).toBeUndefined();
});

it("rejects malformed activity lists without including secrets in the error", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(Response.json([{ code: "arrays", apiKey: "private" }])),
  );
  await expect(activities(school, "token", undefined)).rejects.toThrow(
    /^Invalid Novedu activity list\.$/,
  );
});

it.each(["access_denied", "expired_token"])(
  "stops polling on %s and never follows a supplied external approval link",
  async (error) => {
    const http = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          user_code: "ABC123",
          device_code: "private",
          expires_in: 30,
          interval: 0,
          verification_uri_complete: "https://another.school/device",
        }),
      )
      .mockResolvedValueOnce(Response.json({ error }, { status: 400 }));
    vi.stubGlobal("fetch", http);
    const notify = vi.fn();
    await expect(
      login(school, { notify, prompt: vi.fn(), signal: new AbortController().signal }),
    ).rejects.toThrow(error === "access_denied" ? /denied/ : /expired/);
    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ verificationUri: `${school}/device?user_code=ABC123` }),
    );
    expect(http).toHaveBeenCalledTimes(2);
  },
);

afterEach(() => {
  vi.useRealTimers();
});

function polling(expires = 60) {
  vi.useFakeTimers({ fakeNodeBuiltins: true, now: 0 });
  const controller = new AbortController();
  const http = vi.fn().mockResolvedValueOnce(
    Response.json({
      user_code: "ABC123",
      device_code: "device",
      expires_in: expires,
      interval: 2,
    }),
  );
  vi.stubGlobal("fetch", http);
  const signIn = login(school, { notify: vi.fn(), prompt: vi.fn(), signal: controller.signal });
  return { http, signIn, controller };
}

it.each(["Retry-After", "X-Retry-After"])(
  "survives network errors, 5xx and rate limits with %s",
  async (header) => {
    const { http, signIn } = polling();
    http
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(new Response("bad gateway", { status: 502 }))
      .mockResolvedValueOnce(
        new Response("rate limited", { status: 429, headers: { [header]: "12" } }),
      )
      .mockResolvedValueOnce(Response.json({ error: "authorization_pending" }, { status: 400 }))
      .mockResolvedValueOnce(Response.json({ access_token: "approved", expires_in: 60 }));
    // Reach the 429 after the network error and gateway failure.
    for (let poll = 0; poll < 3; poll++) await vi.advanceTimersToNextTimerAsync();
    await vi.advanceTimersByTimeAsync(12000 - 1);
    expect(http).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(1);
    expect(http).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(7000);
    await expect(signIn).resolves.toMatchObject({ access: "approved" });
    expect(http).toHaveBeenCalledTimes(6);
  },
);

it("expires during a rate limit without polling again", async () => {
  const { http, signIn } = polling(10);
  http.mockResolvedValueOnce(new Response(null, { status: 429, headers: { "Retry-After": "30" } }));
  const expired = expect(signIn).rejects.toThrow(/expired/);
  await vi.advanceTimersByTimeAsync(10000);
  await expired;
  expect(http).toHaveBeenCalledTimes(2);
});

it("discards a token received after device code expiry", async () => {
  const { http, signIn } = polling(10);
  http.mockImplementationOnce(async () => {
    vi.setSystemTime(11000);
    return Response.json({ access_token: "late", expires_in: 60 });
  });
  const expired = expect(signIn).rejects.toThrow(/expired/);
  await vi.advanceTimersByTimeAsync(2000);
  await expired;
  expect(http).toHaveBeenCalledTimes(2);
});

it("honors cancellation during a failed poll", async () => {
  const { http, signIn, controller } = polling();
  http.mockImplementationOnce(() => {
    controller.abort();
    throw new TypeError("connection closed");
  });
  const aborted = expect(signIn).rejects.toMatchObject({ name: "AbortError" });
  await vi.advanceTimersByTimeAsync(2000);
  await aborted;
  expect(http).toHaveBeenCalledTimes(2);
});
