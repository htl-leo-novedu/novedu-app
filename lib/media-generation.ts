import { mediaFile, stageRecording } from "@/lib/media-files";
import {
  type Attempt,
  finishAttempt,
  isCurrent,
  markFailed,
  startAttempt,
} from "@/lib/media-store";
import { SpeechError, speak } from "@/lib/speech/client";
import { SPEECH_MODEL, speechConfig, speechGenerationEnabled } from "@/lib/speech/config";
import { billableCharacters } from "@/lib/speech/input";
import { reportStoreFailure } from "@/lib/store-failure";
import {
  type CreateMedia,
  type MediaInput,
  type MediaResult,
  mediaAccepted,
  mediaUnavailable,
} from "@/lib/tutor-tools/media";
import { recordMediaSynthesis } from "@/lib/usage-store";

function stageLimit() {
  const raw = process.env.NOVEDU_MEDIA_STAGE_MONTHLY_CHARACTER_LIMIT?.trim() ?? "";
  const limit = /^\d+$/.test(raw) ? Number(raw) : 0;
  return Number.isSafeInteger(limit) && limit > 0 ? limit : 0;
}
export function mediaEnabled() {
  return stageLimit() > 0 && speechGenerationEnabled();
}

// Shared by the chat route and the Retry action, including across module bundles.
const shared = globalThis as typeof globalThis & {
  mediaSlots?: { free: number; waiting: (() => void)[] };
};
shared.mediaSlots ??= { free: 3, waiting: [] };
const slots = shared.mediaSlots;

async function generate(job: Attempt) {
  if (slots.free > 0) slots.free--;
  else await new Promise<void>((resolve) => slots.waiting.push(resolve));
  try {
    if (!(await isCurrent(job))) return;
    const file = await mediaFile(job.ownerId, job.id, true);
    const config = speechConfig();
    if (config.kind !== "fake" && config.kind !== "azure") throw new Error("Speech unavailable");
    const audio = await speak(config, job.script);
    await recordMediaSynthesis(job.ownerId, job.characters);
    await stageRecording(file, audio, (publish) => finishAttempt(job, publish));
  } catch (error) {
    reportStoreFailure("media", "generation", error);
    // Only store a student-facing category. Never persist provider messages or file paths.
    await markFailed(
      job,
      error instanceof SpeechError
        ? error.reason === "too large"
          ? "too-long"
          : "speech"
        : "storage",
    );
  } finally {
    const next = slots.waiting.shift();
    if (next) next();
    else slots.free++;
  }
}

function recording({ title, language, turns }: MediaInput) {
  const script = {
    language,
    segments: turns.map(({ speaker, text }) => ({
      voice: `${language}-${speaker === "A" ? "Harper" : "Grant"}:${SPEECH_MODEL}`,
      text,
    })),
  };
  return { title, script, characters: billableCharacters(script) };
}

async function start(owner: string, request: MediaInput | string): Promise<MediaResult> {
  if (!mediaEnabled()) return mediaUnavailable;
  try {
    const job = await startAttempt(
      owner,
      typeof request === "string" ? request : recording(request),
      stageLimit(),
    );
    if (typeof job === "string") return { ok: false, message: job };
    void generate(job).catch((error) => reportStoreFailure("media", "interrupt", error));
    return mediaAccepted;
  } catch (error) {
    reportStoreFailure("media", "start", error);
    return mediaUnavailable;
  }
}

// Only installed by the verified live chat route. Never infer this capability
// from a metering key, a thread or arguments written by a model.
export function liveMedia(owner: string): CreateMedia {
  let used = false;
  return (input) => {
    if (used)
      return Promise.resolve({ ok: false, message: "Only one podcast per reply. Check My Media." });
    used = true;
    return start(owner, input);
  };
}
export function retryMedia(owner: string, id: string) {
  return start(owner, id);
}
