import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import {
  type Context,
  createModels,
  InMemoryCredentialStore,
  type Models,
  normalizeContext,
  type OAuthCredential,
  type Provider,
} from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionHandler,
  ModelSelectEvent,
  RegisteredCommand,
} from "@earendil-works/pi-coding-agent";
import { readStoredCredential } from "@earendil-works/pi-coding-agent";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { inactiveApiKey, invalidApiKey } from "@/lib/coding-http";
import novedu from "./index";

// Keep Pi's provider registry, refresh generations, OAuth resolution and
// OpenAI streaming adapter real. Never consult the developer's auth.json.
vi.mock("@earendil-works/pi-coding-agent", () => ({
  readStoredCredential: vi.fn(),
  parseArgs: () => ({ unknownFlags: new Map() }),
}));

const origin = "https://school.example";
const alice: OAuthCredential = {
  type: "oauth",
  origin,
  access: "alice-session",
  expires: Date.now() + 3600000,
  refresh: "",
};
const bob = { ...alice, access: "bob-session" };
const arrays = {
  code: "arrays",
  title: "Arrays",
  apiKey: `nvk-${"a".repeat(40)}`,
  contextWindow: 128000,
  maxTokens: 16384,
};
const loops = { ...arrays, code: "loops", title: "Loops", apiKey: `nvk-${"b".repeat(40)}` };
const prompt: Context = { messages: [{ role: "user", content: "Help", timestamp: 1 }] };
const http = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("PI_OFFLINE", undefined);
  vi.stubEnv("NOVEDU_SERVER", origin);
  vi.stubGlobal("fetch", http.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
});

function lesson(models: Models, id: string) {
  const model = models.getModel("novedu", id);
  assert.ok(model, `Missing Novedu model ${id}`);
  return model;
}

async function setup(credential = alice) {
  const credentials = new InMemoryCredentialStore();
  const models = createModels({ credentials });
  const signIn = (account: OAuthCredential) => credentials.modify("novedu", async () => account);
  await signIn(credential);
  let command!: RegisteredCommand["handler"];
  let selectModel!: ExtensionHandler<ModelSelectEvent>;
  const setModel = vi.fn().mockResolvedValue(true);
  await novedu({
    registerFlag() {},
    registerProvider: (provider: Provider) => models.setProvider(provider),
    registerCommand: (_name: string, config: RegisteredCommand) => {
      command = config.handler;
    },
    on: (event: string, callback: ExtensionHandler<ModelSelectEvent>) => {
      if (event === "model_select") selectModel = callback;
    },
    setModel,
  } as unknown as ExtensionAPI);
  const ui = { notify: vi.fn(), select: vi.fn(), input: vi.fn() };
  const ctx = {
    ui,
    modelRegistry: { refresh: models.refresh.bind(models), find: models.getModel.bind(models) },
    sessionManager: { getBranch: () => [{ type: "message" }] },
  } as unknown as ExtensionCommandContext;
  const refresh = async (...rows: (typeof arrays)[]) => {
    http.mockResolvedValueOnce(Response.json(rows));
    expect((await models.refresh()).errors.size).toBe(0);
  };
  return {
    models,
    signIn,
    refresh,
    ui,
    setModel,
    run: (input: string) => command(input, ctx),
    switchModel: () =>
      selectModel(
        {
          type: "model_select",
          source: "set",
          previousModel: models.getModel("novedu", "arrays"),
          model: lesson(models, "loops"),
        },
        ctx,
      ),
  };
}

function reply() {
  const data = ["one", "two"].map(
    (content, index) =>
      "data: " +
      JSON.stringify({
        id: "test",
        model: "private-upstream",
        object: "chat.completion.chunk",
        choices: [
          { index: 0, delta: { role: "assistant", content }, finish_reason: index ? "stop" : null },
        ],
      }),
  );
  return new Response([...data, "data: [DONE]", ""].join("\n\n"), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

it("binds concurrent streams to their own keys while switching, keeping keys and upstream ids out of Pi", async () => {
  const { models, refresh, switchModel, ui } = await setup();
  await refresh(arrays, loops);
  const a = lesson(models, "arrays");
  const b = lesson(models, "loops");
  expect(JSON.stringify(models.getModels())).not.toMatch(/nvk-|alice-session/);
  const first = Promise.withResolvers<Response>();
  const started = Promise.withResolvers<void>();
  http
    .mockImplementationOnce(() => {
      started.resolve();
      return first.promise;
    })
    .mockResolvedValueOnce(reply());
  const stream = models.streamSimple(a, prompt);
  await started.promise;
  await switchModel();
  expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining("/new"), "warning");
  const second = await models.complete(b, prompt);
  first.resolve(reply());
  const events = [];
  for await (const event of stream) events.push(event.type);
  expect(events.filter((event) => event === "text_delta")).toHaveLength(2);
  for (const message of [await stream.result(), second]) {
    expect(message.stopReason).toBe("stop");
    expect(JSON.stringify(message)).not.toMatch(/private-upstream|nvk-|alice-session/);
  }
  expect(
    http.mock.calls
      .slice(1)
      .map(([url, options]) => [
        String(url),
        JSON.parse(String(options?.body)).model,
        new Headers(options?.headers).get("authorization"),
      ]),
  ).toEqual(
    [arrays, loops].map((row) => [
      `${origin}/api/coding/v1/chat/completions`,
      row.code,
      `Bearer ${row.apiKey}`,
    ]),
  );
});

it.each(["logout", "account switch"])(
  "ignores an old discovery response after %s",
  async (action) => {
    const { models, refresh, signIn } = await setup();
    await refresh(arrays);
    const late = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    http.mockImplementationOnce(() => {
      started.resolve();
      return late.promise;
    });
    const pending = models.refresh();
    await started.promise;
    if (action === "logout") {
      await models.logout("novedu");
      await models.refresh({ allowNetwork: false });
    } else {
      await signIn(bob);
      await refresh(loops);
    }
    late.resolve(Response.json([arrays]));
    await pending;
    // Even an HTTP transport which ignores the abort must be unable to publish.
    await setImmediate();
    expect(models.getModels().map((m) => m.id)).toEqual(action === "logout" ? [] : ["loops"]);
  },
);

it("rejects stale auth even when both accounts enabled the same code", async () => {
  const { models, refresh, signIn } = await setup();
  await refresh(arrays);
  const model = lesson(models, "arrays");
  const old = await models.getAuth(model);
  assert.ok(old?.auth.apiKey);
  await signIn(bob);
  await refresh({ ...arrays, apiKey: loops.apiKey });
  expect(() =>
    models.getProvider("novedu")?.streamSimple(model, normalizeContext(prompt), old.auth),
  ).toThrow(/login/);
  expect(http).toHaveBeenCalledTimes(2);
});

it("never sends a stored credential to another server", async () => {
  const foreign = { ...alice, origin: "https://another.school" };
  vi.mocked(readStoredCredential).mockReturnValueOnce(foreign);
  const { models, run, ui } = await setup(foreign);
  await run("arrays");
  expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining("/login"), "warning");
  expect(models.getModels()).toHaveLength(0);
  expect(http).not.toHaveBeenCalled();
});

it("discards startup discovery if the saved login changed during the fetch", async () => {
  vi.mocked(readStoredCredential).mockReturnValueOnce(alice).mockReturnValueOnce(bob);
  http.mockResolvedValueOnce(Response.json([arrays]));
  const { models } = await setup(bob);
  expect(http).toHaveBeenCalledOnce();
  expect(models.getModels()).toHaveLength(0);
});

it("expires during a session and blocks a previously selected model", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const { models, refresh } = await setup();
  await refresh(arrays);
  const model = lesson(models, "arrays");
  vi.setSystemTime(alice.expires);
  expect((await models.completeSimple(model, prompt)).stopReason).toBe("error");
  expect(models.getModels()).toHaveLength(0);
  expect(http).toHaveBeenCalledOnce();
});

it.each([invalidApiKey, inactiveApiKey])(
  "drops only the rejected activity on %s",
  async (reject) => {
    const { models, refresh } = await setup();
    await refresh(arrays, loops);
    http.mockResolvedValueOnce(reject());
    const result = await models.completeSimple(lesson(models, "arrays"), prompt);
    expect(result.errorMessage).toContain("activity unavailable");
    expect(models.getModels().map((m) => m.id)).toEqual(["loops"]);
  },
);

it.each([401, 403])(
  "keeps the activity usable and hides provider details after %i",
  async (status) => {
    const { models, refresh } = await setup();
    await refresh(arrays);
    const error = {
      code: status === 401 ? "invalid_api_key" : "key_inactive",
      message: "private detail",
    };
    http.mockResolvedValueOnce(Response.json({ error }, { status })).mockResolvedValueOnce(reply());
    const result = await models.completeSimple(lesson(models, "arrays"), prompt);
    expect(result.errorMessage).toContain("could not access the model");
    expect(result.errorMessage).not.toContain("private detail");
    expect((await models.completeSimple(lesson(models, "arrays"), prompt)).stopReason).toBe("stop");
  },
);

it("recovers from an outage but clears the list when the server rejects the credential", async () => {
  const { models, refresh } = await setup();
  await refresh(arrays);
  http.mockRejectedValueOnce(new Error("offline"));
  expect((await models.refresh()).errors.has("novedu")).toBe(true);
  expect(models.getModels()).toHaveLength(1);
  await refresh(loops);
  expect(models.getModels()[0]?.id).toBe("loops");
  http.mockResolvedValueOnce(new Response(null, { status: 401 }));
  expect((await models.refresh()).errors.has("novedu")).toBe(true);
  expect(models.getModels()).toHaveLength(0);
});

it("selects an existing key without another POST and cleans terminal control characters", async () => {
  const { run, ui, setModel } = await setup();
  http.mockResolvedValueOnce(
    Response.json([{ ...arrays, title: "\x1b[31mArrays\x1b[0m\n  exercise" }]),
  );
  await run("ARRAYS");
  expect(setModel).toHaveBeenCalledWith(
    expect.objectContaining({ id: "arrays", name: "Arrays exercise" }),
  );
  expect(ui.select).not.toHaveBeenCalled();
  expect(http).toHaveBeenCalledOnce();
});

it("cannot finish enabling a lesson after the account changes", async () => {
  const { models, refresh, signIn, run, ui, setModel } = await setup();
  const started = Promise.withResolvers<void>();
  const late = Promise.withResolvers<Response>();
  ui.select.mockResolvedValue("Enable");
  http.mockResolvedValueOnce(Response.json([])).mockImplementationOnce(() => {
    started.resolve();
    return late.promise;
  });
  const pending = run("arrays");
  await started.promise;
  await signIn(bob);
  await refresh(loops);
  late.resolve(Response.json(arrays));
  await pending;
  expect(setModel).not.toHaveBeenCalled();
  expect(models.getModels().map((m) => m.id)).toEqual(["loops"]);
});

it("rejects an invalid code before confirmation or selection", async () => {
  const { run, ui, setModel } = await setup();
  http.mockResolvedValueOnce(Response.json([arrays]));
  await run("https://other.example/arrays");
  expect(ui.notify).toHaveBeenCalledWith(expect.stringContaining(origin), "warning");
  expect(ui.select).not.toHaveBeenCalled();
  expect(setModel).not.toHaveBeenCalled();
  expect(http).toHaveBeenCalledOnce();
});

it("passes cancellation to the transport and can send another request", async () => {
  const { models, refresh } = await setup();
  await refresh(arrays);
  const model = lesson(models, "arrays");
  const controller = new AbortController();
  const started = Promise.withResolvers<AbortSignal>();
  http.mockImplementationOnce(
    (_input, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal;
        assert.ok(signal);
        started.resolve(signal);
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      }),
  );
  const pending = models.completeSimple(model, prompt, { signal: controller.signal });
  const signal = await started.promise;
  controller.abort();
  expect((await pending).stopReason).toBe("aborted");
  expect(signal.aborted).toBe(true);
  http.mockResolvedValueOnce(reply());
  expect((await models.completeSimple(model, prompt)).stopReason).toBe("stop");
});

it("keeps the previous lesson selected when an activity is unavailable", async () => {
  const { run, ui, setModel } = await setup();
  ui.select.mockResolvedValue("Enable");
  http
    .mockResolvedValueOnce(Response.json([arrays]))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  await run("missing");
  expect(ui.notify).toHaveBeenCalledWith(
    expect.stringContaining("Could not enable missing"),
    "error",
  );
  expect(setModel).not.toHaveBeenCalled();
});
