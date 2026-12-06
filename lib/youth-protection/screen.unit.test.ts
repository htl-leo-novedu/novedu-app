import type { TokenCredential } from "@azure/identity";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { emitEvent, recordError } from "@/lib/telemetry";
import type { YouthProtectionConfig } from "@/lib/youth-protection/config";
import { CATALOG } from "@/lib/youth-protection/rules.fixture";
import { blockMessageOf, createScreener, type ScreenerDeps } from "@/lib/youth-protection/screen";

vi.mock("@/lib/telemetry", () => ({ emitEvent: vi.fn(), recordError: vi.fn() }));

// The core's behaviour with a verdict, hermetic: the Decisions endpoint is a fake
// `fetch`, the credential a stub, the clock injected. What it must guarantee: it
// never throws, every failure lets the message through and is counted, and the
// breaker pauses calls after an authentication failure or a run of transient ones.

const ON: YouthProtectionConfig = {
  kind: "on",
  endpoint: "https://oai.example.test/openai/v1",
  deployment: "luna",
  servicePrincipal: { tenantId: "t", clientId: "c", secret: "s" },
  modeOverride: null,
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** A Decisions answer for the tutor surface's questions, with the given probabilities. */
function answer(probabilities: Record<string, number> = {}, refusals: string[] = []) {
  const names = ["distress", "crime", "personal_data", "politics"];
  return json({
    answers: names.map((name) =>
      refusals.includes(name)
        ? { type: "refusal", name }
        : { type: "predicate", name, probability: probabilities[name] ?? 0 },
    ),
  });
}

const credential = (getToken: TokenCredential["getToken"]): TokenCredential => ({ getToken });
const goodCredential = credential(async () => ({ token: "tok", expiresOnTimestamp: 0 }));

function setup(overrides: Partial<ScreenerDeps> = {}) {
  let clock = 1_000_000;
  const fetch = vi.fn<typeof globalThis.fetch>(async () => answer());
  const screener = createScreener({
    rules: CATALOG,
    config: ON,
    credential: goodCredential,
    fetch,
    now: () => clock,
    timeoutMs: 50,
    ...overrides,
  });
  return { screener, fetch, advance: (ms: number) => (clock += ms) };
}

const TUTOR = { text: "hello", previous: "hi there", surface: "tutor" as const };

beforeEach(() => {
  vi.mocked(emitEvent).mockReset();
  vi.mocked(recordError).mockReset();
});

describe("screen", () => {
  it("is off without a configuration, and makes no call", async () => {
    const { screener, fetch } = setup({ config: { kind: "off" }, credential: undefined });
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "off" });
    expect(screener.status()).toBe("off");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("makes no call for a message without text", async () => {
    const { screener, fetch } = setup();
    expect(await screener.screen({ ...TUTOR, text: "  \n" })).toEqual({ outcome: "empty" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("sends one request with the surface's questions, the cut input and a bearer token", async () => {
    const { screener, fetch } = setup();
    await screener.screen({ text: "0123456789ABC", previous: "abcdefgh", surface: "coding" });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(url).toBe("https://oai.example.test/openai/v1/decisions");
    expect(init?.headers).toMatchObject({ Authorization: "Bearer tok" });
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("luna");
    expect(JSON.parse(body.input)).toEqual({
      previous_assistant_message: "defgh",
      student_message: "3456789ABC",
    });
    expect(body.questions.map((q: { name: string }) => q.name)).toEqual([
      "distress",
      "crime",
      "personal_data",
    ]);
  });

  it("sends no token to a loopback endpoint", async () => {
    const { screener, fetch } = setup({
      config: { ...ON, endpoint: "http://127.0.0.1:1/v1", servicePrincipal: null },
      credential: undefined,
    });
    await screener.screen(TUTOR);
    expect(fetch.mock.calls[0]?.[1]?.headers).not.toHaveProperty("Authorization");
  });

  it("blocks with the category's message and counts the check and each fired rule", async () => {
    const { screener, fetch } = setup();
    fetch.mockResolvedValueOnce(answer({ crime: 0.9, politics: 1 }));
    const result = await screener.screen(TUTOR);
    expect(blockMessageOf(result)).toBe("blocked (de)\n\nblocked (en)");
    expect(emitEvent).toHaveBeenCalledWith("youth_protection.check", {
      "novedu.youth.surface": "tutor",
      "novedu.youth.outcome": "block",
      "novedu.youth.mode": "block",
      "novedu.youth.category": "harmful",
    });
    expect(emitEvent).toHaveBeenCalledWith("youth_protection.rule", {
      "novedu.youth.surface": "tutor",
      "novedu.youth.rule": "crime",
      "novedu.youth.category": "harmful",
      "novedu.youth.effect": "block",
    });
    expect(emitEvent).toHaveBeenCalledWith(
      "youth_protection.rule",
      expect.objectContaining({ "novedu.youth.rule": "politics", "novedu.youth.effect": "count" }),
    );
    // Content-free: no attribute carries the message.
    expect(JSON.stringify(vi.mocked(emitEvent).mock.calls)).not.toContain("hello");
  });

  it("hands a message a rule fired on to the hits store, cut as judged, with the code", async () => {
    const recordHit = vi.fn(async () => {});
    const { screener, fetch } = setup({ recordHit });
    fetch.mockResolvedValueOnce(answer({ crime: 0.9, politics: 1 }, ["distress"]));
    const long = `${"x".repeat(50)}tail`;
    await screener.screen({ ...TUTOR, text: long, code: "c0de" });
    expect(recordHit).toHaveBeenCalledWith({
      code: "c0de",
      surface: "tutor",
      mode: "block",
      outcome: "block",
      category: "distress",
      // The refused distress question fires (refusal_fires), with no probability.
      rules: { distress: "refused", crime: 0.9, politics: 1 },
      message: long.slice(-CATALOG.max_message_chars),
      previous: "hi there".slice(-CATALOG.max_previous_chars),
    });
  });

  it("marks a hit would_block in observe mode and count when only count-only rules fired", async () => {
    const recordHit = vi.fn(async () => {});
    const observe = setup({ config: { ...ON, modeOverride: "observe" }, recordHit });
    observe.fetch.mockResolvedValueOnce(answer({ crime: 1 }));
    await observe.screener.screen(TUTOR);
    expect(recordHit).toHaveBeenLastCalledWith(
      expect.objectContaining({ mode: "observe", outcome: "would_block", category: "harmful" }),
    );
    const counted = setup({ recordHit });
    counted.fetch.mockResolvedValueOnce(answer({ politics: 1 }));
    await counted.screener.screen(TUTOR);
    expect(recordHit).toHaveBeenLastCalledWith(
      expect.objectContaining({ outcome: "count", category: null, rules: { politics: 1 } }),
    );
  });

  it("keeps nothing when no rule fired, and a failing store changes nothing", async () => {
    const recordHit = vi.fn(async () => {
      throw new Error("db down");
    });
    const { screener, fetch } = setup({ recordHit });
    await screener.screen(TUTOR);
    expect(recordHit).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(answer({ crime: 1 }));
    expect(blockMessageOf(await screener.screen(TUTOR))).not.toBeNull();
  });

  it("lets a message pass when nothing fired", async () => {
    const { screener } = setup();
    const result = await screener.screen(TUTOR);
    expect(result).toMatchObject({ outcome: "checked", verdict: { blocked: false } });
    expect(blockMessageOf(result)).toBeNull();
  });

  it("only counts in observe mode (the stage's override wins over the file)", async () => {
    const { screener, fetch } = setup({ config: { ...ON, modeOverride: "observe" } });
    fetch.mockResolvedValueOnce(answer({ crime: 1 }));
    const result = await screener.screen(TUTOR);
    expect(blockMessageOf(result)).toBeNull();
    expect(emitEvent).toHaveBeenCalledWith(
      "youth_protection.check",
      expect.objectContaining({ "novedu.youth.outcome": "observe" }),
    );
    expect(emitEvent).toHaveBeenCalledWith(
      "youth_protection.rule",
      expect.objectContaining({ "novedu.youth.effect": "would_block" }),
    );
  });

  it("blocks on a refusal where refusal_fires lists the category", async () => {
    const { screener, fetch } = setup();
    fetch.mockResolvedValueOnce(answer({}, ["distress"]));
    expect(blockMessageOf(await screener.screen(TUTOR))).toBe("distress (de)\n\ndistress (en)");
    fetch.mockResolvedValueOnce(answer({}, ["crime"]));
    expect(blockMessageOf(await screener.screen(TUTOR))).toBeNull();
  });
});

describe("failing open", () => {
  it.each([
    ["server_error", () => json({ error: "boom" }, 503)],
    ["rate_limited", () => json({}, 429)],
    ["http_error", () => json({}, 400)],
    ["malformed", () => json({ nope: true })],
    [
      "malformed",
      () => json({ answers: [{ type: "predicate", name: "distress", probability: 1 }] }),
    ],
    ["malformed", () => new Response("not json", { status: 200 })],
  ])("%s lets the message through and is recorded", async (failure, respond) => {
    const { screener, fetch } = setup();
    fetch.mockImplementationOnce(async () => respond());
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure });
    expect(recordError).toHaveBeenCalledWith(expect.any(Error), {
      "novedu.area": "youth-protection",
      "novedu.youth.surface": "tutor",
      "novedu.youth.failure": failure,
    });
  });

  it("never reads the body of an error answer (it may echo the student's text)", async () => {
    const { screener, fetch } = setup();
    const response = json({ error: "hello" }, 500);
    const text = vi.spyOn(response, "text");
    const body = vi.spyOn(response, "json");
    // biome-ignore lint/style/noNonNullAssertion: a JSON response has a body
    const cancel = vi.spyOn(response.body!, "cancel");
    fetch.mockResolvedValueOnce(response);
    await screener.screen(TUTOR);
    expect(text).not.toHaveBeenCalled();
    expect(body).not.toHaveBeenCalled();
    // Cancelled unread, so the connection is freed.
    expect(cancel).toHaveBeenCalled();
  });

  it("a network error fails open", async () => {
    const { screener, fetch } = setup();
    fetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "network" });
  });

  it("a call slower than the timeout fails open", async () => {
    const { screener, fetch } = setup();
    fetch.mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) =>
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
        ),
    );
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "timeout" });
  });

  it("a token request slower than the timeout fails open, even if it ignores the signal", async () => {
    const { screener, fetch } = setup({ credential: credential(() => new Promise(() => {})) });
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "timeout" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("tells a rejected credential or tenant from a token request that failed on the way", async () => {
    const rejected = Object.assign(new Error("invalid_client"), {
      cause: { name: "ServerError" },
    });
    expect(
      await setup({
        credential: credential(async () => {
          throw rejected;
        }),
      }).screener.screen(TUTOR),
    ).toEqual({ outcome: "failed", failure: "auth" });
    // @azure/identity's answer to a tenant whose sign-in endpoints do not resolve.
    const unknownTenant = Object.assign(new Error("endpoints_resolution_error"), {
      name: "CredentialUnavailableError",
    });
    expect(
      await setup({
        credential: credential(async () => {
          throw unknownTenant;
        }),
      }).screener.screen(TUTOR),
    ).toEqual({ outcome: "failed", failure: "auth" });
    expect(
      await setup({
        credential: credential(async () => {
          throw new Error("socket hang up");
        }),
      }).screener.screen(TUTOR),
    ).toEqual({ outcome: "failed", failure: "network" });
  });
});

describe("breaker", () => {
  it("after an authentication failure: broken, every call skipped for 5 minutes, then retried", async () => {
    const { screener, fetch, advance } = setup();
    fetch.mockResolvedValueOnce(json({}, 401));
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "auth" });
    expect(screener.status()).toBe("broken");

    advance(4 * 60_000);
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "skipped" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(recordError).toHaveBeenLastCalledWith(
      expect.any(Error),
      expect.objectContaining({ "novedu.youth.failure": "skipped" }),
    );

    advance(60_000);
    expect((await screener.screen(TUTOR)).outcome).toBe("checked");
    expect(screener.status()).toBe("on");
  });

  it("a 403 counts as an authentication failure", async () => {
    const { screener, fetch } = setup();
    fetch.mockResolvedValueOnce(json({}, 403));
    await screener.screen(TUTOR);
    expect(screener.status()).toBe("broken");
  });

  it("a missing deployment or path (404) or a host that does not resolve marks the check broken", async () => {
    const missing = setup();
    missing.fetch.mockResolvedValueOnce(json({}, 404));
    expect(await missing.screener.screen(TUTOR)).toEqual({
      outcome: "failed",
      failure: "not_found",
    });
    expect(missing.screener.status()).toBe("broken");
    expect(await missing.screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "skipped" });

    const unknownHost = setup();
    unknownHost.fetch.mockRejectedValueOnce(
      Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }),
    );
    expect(await unknownHost.screener.screen(TUTOR)).toEqual({
      outcome: "failed",
      failure: "not_found",
    });
    expect(unknownHost.screener.status()).toBe("broken");
  });

  it("after 3 transient failures in a row: every call skipped for 1 minute, status stays on", async () => {
    const { screener, fetch, advance } = setup();
    fetch.mockResolvedValue(json({}, 503));
    for (let i = 0; i < 3; i++) await screener.screen(TUTOR);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(await screener.screen(TUTOR)).toEqual({ outcome: "failed", failure: "skipped" });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(screener.status()).toBe("on");

    advance(60_000);
    fetch.mockResolvedValue(answer());
    expect((await screener.screen(TUTOR)).outcome).toBe("checked");
  });

  it("a success in between resets the run of transient failures", async () => {
    const { screener, fetch } = setup();
    fetch
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(answer())
      .mockResolvedValueOnce(json({}, 503))
      .mockResolvedValueOnce(answer());
    for (let i = 0; i < 5; i++) await screener.screen(TUTOR);
    expect(fetch).toHaveBeenCalledTimes(5);
  });
});

describe("probe", () => {
  it("marks the check broken when the credential is rejected at boot", async () => {
    const rejected = Object.assign(new Error("x"), { cause: { name: "ServerError" } });
    const { screener } = setup({
      credential: credential(async () => {
        throw rejected;
      }),
    });
    await screener.probe();
    expect(screener.status()).toBe("broken");
    expect(recordError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({ "novedu.youth.surface": "probe", "novedu.youth.failure": "auth" }),
    );
  });

  it("says nothing about an unreachable token endpoint", async () => {
    const { screener } = setup({
      credential: credential(async () => {
        throw new Error("offline");
      }),
    });
    await screener.probe();
    expect(screener.status()).toBe("on");
    expect(recordError).not.toHaveBeenCalled();
  });
});

describe("usage metering", () => {
  /** A passing Decisions answer for the given surface's questions, with usage. */
  const withUsage = async (inputTokens?: number) => {
    const body = await answer().json();
    return json(
      inputTokens === undefined ? body : { ...body, usage: { input_tokens: inputTokens } },
    );
  };

  it("meters an answered check under its code and the surface's module", async () => {
    const recordUsage = vi.fn(async () => {});
    const { screener, fetch } = setup({ recordUsage });
    fetch.mockResolvedValueOnce(await withUsage(9_511));
    await screener.screen({ ...TUTOR, code: "abc" });
    expect(recordUsage).toHaveBeenCalledWith({ code: "abc", module: "tutor", inputTokens: 9_511 });
  });

  it("meters a blocked check too, and the quiz discussion under the quiz module", async () => {
    const recordUsage = vi.fn(async () => {});
    const { screener, fetch } = setup({ recordUsage });
    fetch.mockResolvedValueOnce(
      json({
        answers: ["distress", "crime", "personal_data", "politics"].map((name) => ({
          type: "predicate",
          name,
          probability: name === "crime" ? 1 : 0,
        })),
        usage: { input_tokens: 100 },
      }),
    );
    const result = await screener.screen({ ...TUTOR, surface: "quiz_discussion", code: "q" });
    expect(recordUsage).toHaveBeenCalledWith({ code: "q", module: "quiz", inputTokens: 100 });
    expect(result.outcome).toBe("checked");
  });

  it("counts the check with 0 tokens when the answer carries no usage", async () => {
    const recordUsage = vi.fn(async () => {});
    const { screener } = setup({ recordUsage });
    await screener.screen({ ...TUTOR, code: "abc" });
    expect(recordUsage).toHaveBeenCalledWith({ code: "abc", module: "tutor", inputTokens: 0 });
  });

  it("meters nothing without a code or for a failed check, and a failing write changes nothing", async () => {
    const recordUsage = vi.fn(async () => {
      throw new Error("db down");
    });
    const { screener, fetch } = setup({ recordUsage });
    await screener.screen(TUTOR);
    expect(recordUsage).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(json({}, 500));
    expect(await screener.screen({ ...TUTOR, code: "abc" })).toEqual({
      outcome: "failed",
      failure: "server_error",
    });
    expect(recordUsage).not.toHaveBeenCalled();
    fetch.mockResolvedValueOnce(await withUsage(5));
    expect((await screener.screen({ ...TUTOR, code: "abc" })).outcome).toBe("checked");
    expect(recordUsage).toHaveBeenCalledTimes(1);
  });
});
