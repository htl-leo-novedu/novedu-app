import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_RECORDING_BYTES } from "@/lib/speech/audio-cache";

const getToken = vi.hoisted(() => vi.fn());
vi.mock("@azure/identity", () => ({
  getBearerTokenProvider: () => getToken,
  ManagedIdentityCredential: class {},
}));

const { probeSpeech, synthesize } = await import("@/lib/speech/client");

const CONFIG = {
  kind: "azure",
  endpoint: "https://speech.cognitiveservices.azure.com",
  credential: { kind: "managed-identity" },
} as const;
const INPUT = {
  language: "de-DE",
  segments: [{ voice: "de-DE-Mia:MAI-Voice-2.1", text: "Geheimer Text" }],
};

const fetchMock = vi.fn<typeof fetch>();
const mp3 = (body: BodyInit | null, headers: Record<string, string> = {}) =>
  new Response(body, { headers: { "content-type": "audio/mpeg", ...headers } });
const run = () => synthesize(CONFIG, INPUT);

beforeEach(() => {
  getToken.mockResolvedValue("entra-token");
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("synthesize", () => {
  it("posts the SSML to the resource's own host and returns the whole MP3", async () => {
    fetchMock.mockResolvedValue(mp3("mp3 bytes", { "content-length": "9" }));
    expect(await run()).toEqual(new TextEncoder().encode("mp3 bytes"));

    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe("https://speech.cognitiveservices.azure.com/tts/cognitiveservices/v1");
    expect(init).toMatchObject({
      method: "POST",
      redirect: "error",
      headers: {
        Authorization: "Bearer entra-token",
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": "audio-24khz-48kbitrate-mono-mp3",
      },
      body: expect.stringContaining('<voice name="de-DE-Mia:MAI-Voice-2.1">Geheimer Text</voice>'),
    });
  });

  it.each([
    [400, /voice/],
    [401, /not allowed/],
    [403, /not allowed/],
    [429, /busy/],
    [503, /not available/],
  ])("explains HTTP %i without the text or the token", async (status, message) => {
    fetchMock.mockResolvedValue(new Response("Geheimer Text entra-token", { status }));
    const error = await run().catch((e) => e);
    expect(error).toMatchObject({ name: "SpeechError", reason: `HTTP ${status}` });
    expect(error.message).toMatch(message);
    expect(`${error.message}${error.reason}`).not.toMatch(/Geheim|entra-token/);
  });

  it.each([
    ["another type", () => new Response("<html>", { headers: { "content-type": "text/html" } })],
    ["no body", () => mp3(null)],
    ["a body shorter than announced", () => mp3("mp3", { "content-length": "9" })],
    [
      "an interrupted body",
      () =>
        mp3(
          new ReadableStream({
            start(controller) {
              controller.enqueue(new Uint8Array(3));
              controller.error(new Error("socket closed"));
            },
          }),
        ),
    ],
  ])("refuses %s", async (_case, response) => {
    fetchMock.mockResolvedValue(response());
    await expect(run()).rejects.toMatchObject({ name: "SpeechError" });
  });

  it("stops a download over the size limit and asks for a shorter text", async () => {
    const cancel = vi.fn();
    fetchMock.mockResolvedValue(
      mp3(
        new ReadableStream({
          pull: (controller) => controller.enqueue(new Uint8Array(MAX_RECORDING_BYTES / 2)),
          cancel,
        }),
      ),
    );
    await expect(run()).rejects.toThrow(/shorten/);
    expect(cancel).toHaveBeenCalled();
  });

  it("reports a timeout", async () => {
    fetchMock.mockRejectedValue(new DOMException("slow", "TimeoutError"));
    await expect(run()).rejects.toMatchObject({ reason: "timeout" });
  });

  it("drops the Entra message, which can name tenants and clients", async () => {
    getToken.mockRejectedValue(new Error("AADSTS7000215 tenant 1234"));
    const error = await run().catch((e) => e);
    expect(`${error.message}${error.reason}`).not.toContain("1234");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("probeSpeech", () => {
  it("asks for the voice list, never for speech", async () => {
    fetchMock.mockResolvedValue(new Response("[]", { status: 403 }));
    expect(await probeSpeech(CONFIG, 1000)).toBe(403);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      "https://speech.cognitiveservices.azure.com/tts/cognitiveservices/voices/list",
    ]);
  });
});
