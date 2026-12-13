"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Spinner } from "@/components/spinner";
import { Button } from "@/components/ui/button";
import { FieldError } from "@/components/ui/field";
import { SEGMENTED_NAV, segmentedItemVariants } from "@/components/ui/segmented-nav";
import { type ComprehensionMode, type ComprehensionPublic, offersAudio } from "@/lib/quiz-types";
import type { LoadAudioResult } from "@/lib/speech/quiz-audio";
import { cn } from "@/lib/utils";

// The material of a comprehension question: the mode choice, the native audio player and
// the transcript. Shared by the student quiz and the teacher's preview; the caller's
// `loadAudio` decides who may load what.
//
// The MP3 is fetched on the first Play only and stays in memory while this component
// lives. The player stays mounted through a mode change, so Listen and Both keep playing;
// Read pauses it. Playback starts by itself only as the answer to the student's own Play:
// choosing Read or leaving the question withdraws that wish, so a late download never
// starts speaking.

const MODE_LABELS: Record<ComprehensionMode, string> = {
  listen: "Listen",
  read: "Read",
  both: "Both",
};

const AUDIO_MISSING = "Audio is not available yet. Please let your teacher know.";
const AUDIO_FAILED = "The audio could not be loaded. Please try again.";

type AudioState =
  | { status: "idle" | "loading" | "missing" }
  | { status: "error"; message: string }
  | { status: "ready"; url: string };

export function ComprehensionMaterial({
  comprehension,
  loadAudio,
}: {
  comprehension: ComprehensionPublic;
  loadAudio: () => Promise<LoadAudioResult>;
}) {
  const { modes, language, transcript } = comprehension;
  const [mode, setMode] = useState<ComprehensionMode>(modes[0] ?? "read");
  const listening = mode !== "read";

  return (
    <div className="flex flex-col gap-4">
      {modes.length > 1 ? <ModeChoice modes={modes} mode={mode} onChange={setMode} /> : null}
      {offersAudio(comprehension) ? (
        <AudioPlayer listening={listening} loadAudio={loadAudio} />
      ) : null}
      {mode !== "listen" && transcript ? (
        <div lang={language} className="flex flex-col gap-2 leading-relaxed">
          {transcript.map((turn, i) => (
            // The transcript never changes order, so the index is a stable key.
            // biome-ignore lint/suspicious/noArrayIndexKey: see above
            <p key={i} className="whitespace-pre-line">
              {turn.speaker === undefined ? null : <strong>{turn.speaker}: </strong>}
              {turn.text}
            </p>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function ModeChoice({
  modes,
  mode,
  onChange,
}: {
  modes: ComprehensionMode[];
  mode: ComprehensionMode;
  onChange: (mode: ComprehensionMode) => void;
}) {
  const name = useId();
  return (
    <fieldset>
      <legend className="sr-only">How do you want to take in the material?</legend>
      <div className={SEGMENTED_NAV}>
        {modes.map((option) => (
          <label
            key={option}
            className={cn(
              segmentedItemVariants({ active: mode === option }),
              "cursor-pointer has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
            )}
          >
            <input
              type="radio"
              name={name}
              value={option}
              checked={mode === option}
              onChange={() => onChange(option)}
              className="sr-only"
            />
            {MODE_LABELS[option]}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function AudioPlayer({
  listening,
  loadAudio,
}: {
  /** False in Read: the player is hidden and paused, its download kept. */
  listening: boolean;
  loadAudio: () => Promise<LoadAudioResult>;
}) {
  const [audio, setAudio] = useState<AudioState>({ status: "idle" });
  const player = useRef<HTMLAudioElement>(null);
  // The student pressed Play and has not moved on since.
  const wantsToListen = useRef(false);
  const mounted = useRef(false);
  const url = audio.status === "ready" ? audio.url : null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      wantsToListen.current = false;
    };
  }, []);

  useEffect(() => {
    if (listening) return;
    wantsToListen.current = false;
    player.current?.pause();
  }, [listening]);

  useEffect(() => {
    const element = player.current;
    if (!url || !element) return;
    if (wantsToListen.current) {
      wantsToListen.current = false;
      // The player takes the place of the button the student just used, unless they went
      // on to type an answer meanwhile.
      if (document.activeElement === document.body) element.focus();
      // A browser that wants another gesture refuses; its own Play button is there.
      element.play().catch(() => {});
    }
    return () => {
      // A detached element would keep playing.
      element.pause();
      URL.revokeObjectURL(url);
    };
  }, [url]);

  async function play() {
    if (audio.status === "loading") return;
    wantsToListen.current = true;
    setAudio({ status: "loading" });
    const result = await loadAudio().catch(
      (): LoadAudioResult => ({ status: "error", message: AUDIO_FAILED }),
    );
    if (!mounted.current) return;
    if (result.status === "ready") {
      const blob = new Blob([result.audio], { type: "audio/mpeg" });
      setAudio({ status: "ready", url: URL.createObjectURL(blob) });
    } else {
      setAudio(result);
    }
  }

  return (
    <div className={cn("flex flex-col items-start gap-2", !listening && "hidden")}>
      {url ? (
        // biome-ignore lint/a11y/useMediaCaption: the transcript stands next to the player wherever the teacher allows it; a listening exercise has none on purpose.
        <audio ref={player} controls src={url} aria-label="Recording" className="w-full max-w-md" />
      ) : (
        <>
          {/* Always mounted: screen readers announce a change, not a new element. Sighted
              students see the loading state on the button. */}
          <p role="status" className={audio.status === "missing" ? "text-sm" : "sr-only"}>
            {audio.status === "missing"
              ? AUDIO_MISSING
              : audio.status === "loading"
                ? "Loading audio"
                : ""}
          </p>
          {audio.status === "error" ? <FieldError>{audio.message}</FieldError> : null}
          {/* Stays focusable while it loads, so the keyboard does not lose its place. */}
          <Button onClick={play} aria-disabled={audio.status === "loading"}>
            {audio.status === "loading" ? (
              <>
                <Spinner /> Loading audio…
              </>
            ) : audio.status === "idle" ? (
              "Play"
            ) : (
              "Try again"
            )}
          </Button>
        </>
      )}
      <p className="text-sm text-foreground/55">The voices in this recording are synthetic.</p>
    </div>
  );
}
