import { SpeechError } from "@/lib/speech/client";
import { FAKE_RECORDING_BASE64 } from "@/lib/speech/fake-recording";
import type { SpeechInput } from "@/lib/speech/input";

// Fake Speech for local development and the automated tests (docs/testing.md): the same
// short clip for every text, without Azure. `speechConfig()` selects it only outside
// production. Two markers in the spoken text control failures:
//
//   FAKE-SPEECH-FAIL        always fails
//   FAKE-SPEECH-FAIL-ONCE   fails, works on the next attempt, then starts over
//
// SERVER-ONLY.

// Creation and retry can come from different Next.js module bundles.
const shared = globalThis as typeof globalThis & { fakeSpeechFailures?: Set<string> };
shared.fakeSpeechFailures ??= new Set<string>();
const failedOnce = shared.fakeSpeechFailures;

export async function fakeSynthesize(input: SpeechInput): Promise<Uint8Array<ArrayBuffer>> {
  const text = input.segments.map((segment) => segment.text).join("\n");
  const failure = new SpeechError("Fake Speech was told to fail.", "fake failure");
  if (text.includes("FAKE-SPEECH-FAIL-ONCE")) {
    if (!failedOnce.delete(text)) {
      failedOnce.add(text);
      throw failure;
    }
  } else if (text.includes("FAKE-SPEECH-FAIL")) {
    throw failure;
  }
  return new Uint8Array(Buffer.from(FAKE_RECORDING_BASE64, "base64"));
}
