import { getBearerTokenProvider } from "@azure/identity";
import { buildSpeechCredential } from "@/lib/azure-credential";
import { withTimeout } from "@/lib/promise-timeout";
import type { SpeechConfig } from "@/lib/speech/config";
import { buildSsml, SPEECH_OUTPUT_FORMAT, type SpeechInput } from "@/lib/speech/input";

// The ONE client of Azure Speech (docs/azure-runtime-env.md, "Quiz audio"): one
// synchronous REST call per recording. Called by teacher quiz generation and student podcasts.
//
// Plain `Authorization: Bearer <Entra token>` works on the resource's OWN host only; the
// regional hosts want an `aad#<resource id>#<token>` form. Importing this module creates
// no credential and opens no connection.
//
// Errors carry a message written for teachers. Never log the text, the audio or a token.
// SERVER-ONLY.

type AzureSpeech = Extract<SpeechConfig, { kind: "azure" }>;

const SCOPE = "https://cognitiveservices.azure.com/.default";
const TOKEN_TIMEOUT_MS = 15_000;
/** One request per recording. Verify near-limit scripts on the target resource before rollout. */
const SYNTHESIS_TIMEOUT_MS = 120_000;

/** About ten minutes at 48 kbit/s, where Azure cuts a recording off. */
export const MAX_RECORDING_BYTES = 3_500_000;

/** A failed generation. `message` is shown to the teacher. */
export class SpeechError extends Error {
  override name = "SpeechError";
  /** Content-free cause for the server log, such as `HTTP 403`. */
  readonly reason: string;
  constructor(message: string, reason: string) {
    super(message);
    this.reason = reason;
  }
}

let tokenProvider: (() => Promise<string>) | undefined;

async function bearerToken({ credential }: AzureSpeech): Promise<string> {
  // The configuration cannot change within a process, so one provider (and its token
  // cache) serves every call.
  tokenProvider ??= getBearerTokenProvider(buildSpeechCredential(credential), SCOPE);
  return withTimeout(tokenProvider(), "Entra token acquisition", TOKEN_TIMEOUT_MS);
}

function statusMessage(status: number): string {
  if (status === 400) {
    return "Azure Speech rejected the request. Check that every voice exists for this language.";
  }
  if (status === 401 || status === 403) {
    return "Novedu is not allowed to use Azure Speech. Please tell your Novedu administrator.";
  }
  if (status === 429) return "Azure Speech is busy. Wait a moment and try again.";
  return "Azure Speech is not available right now. Try again later.";
}

const interrupted = (reason: string) =>
  new SpeechError("The recording could not be downloaded completely. Try again.", reason);

/** Reads the body up to the size limit; more than that is refused, not cut off. */
async function readBounded(response: Response): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > MAX_RECORDING_BYTES) {
      // Leaving the loop cancels the download.
      throw new SpeechError("The recording is too long. Please shorten the text.", "too large");
    }
    chunks.push(chunk);
  }
  if (size === 0) throw interrupted("empty");
  const expected = response.headers.get("content-length");
  if (expected !== null && Number(expected) !== size) throw interrupted("incomplete");

  const audio = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    audio.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return audio;
}

/** One complete MP3 for `input`, or a `SpeechError`. */
export async function synthesize(
  config: AzureSpeech,
  input: SpeechInput,
): Promise<Uint8Array<ArrayBuffer>> {
  let token: string;
  try {
    token = await bearerToken(config);
  } catch {
    // The Entra message can name tenant and client ids, so it is dropped.
    throw new SpeechError(statusMessage(401), "no Entra token");
  }
  try {
    const response = await fetch(`${config.endpoint}/tts/cognitiveservices/v1`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/ssml+xml",
        "X-Microsoft-OutputFormat": SPEECH_OUTPUT_FORMAT,
        "User-Agent": "novedu",
      },
      body: buildSsml(input),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(SYNTHESIS_TIMEOUT_MS),
    });
    const type = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (response.status !== 200 || type !== "audio/mpeg") {
      await response.body?.cancel();
      throw response.status === 200
        ? new SpeechError(statusMessage(500), "not an MP3")
        : new SpeechError(statusMessage(response.status), `HTTP ${response.status}`);
    }
    return await readBounded(response);
  } catch (error) {
    if (error instanceof SpeechError) throw error;
    if (error instanceof Error && error.name === "TimeoutError") {
      throw new SpeechError("Azure Speech took too long. Try again.", "timeout");
    }
    throw interrupted("network error");
  }
}

/**
 * Checks endpoint, identity and role without paying for speech: the voice list needs the
 * same access as a synthesis. Returns the HTTP status.
 */
export async function probeSpeech(config: AzureSpeech, timeoutMs: number): Promise<number> {
  const token = await bearerToken(config);
  const response = await fetch(`${config.endpoint}/tts/cognitiveservices/voices/list`, {
    headers: { Authorization: `Bearer ${token}`, "User-Agent": "novedu" },
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  await response.body?.cancel();
  return response.status;
}

export async function speak(
  config: Extract<SpeechConfig, { kind: "azure" | "fake" }>,
  input: SpeechInput,
): Promise<Uint8Array<ArrayBuffer>> {
  if (config.kind === "azure") return synthesize(config, input);
  const { fakeSynthesize } = await import("@/lib/speech/fake");
  return fakeSynthesize(input);
}
