"use client";

import { useEffect, useRef, useState } from "react";
import { QuestionPresentation } from "@/app/_quiz/question-presentation";
import { Spinner } from "@/components/spinner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cardVariants } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FieldError } from "@/components/ui/field";
import {
  deletePreviewAudio,
  generatePreviewAudio,
  loadPreviewAudio,
} from "@/lib/quiz-preview-actions";
import type { ResolvedQuiz, ResolvedQuizQuestion } from "@/lib/quiz-types";
import type { LoadAudioResult } from "@/lib/speech/quiz-audio";
import { cn } from "@/lib/utils";

// The loaded preview: every question of the quiz in its declared order, the selected one
// as students see it, and the recordings. It stops where an answer would start.
//
// "Generate all audio" is this page calling the single-question action one after the
// other. There is no job on the server, so leaving the page ends it after the recording
// that is being made.

export interface PreviewAudio {
  question: string;
  /** Equal for questions that share one recording. */
  recording: number;
  ready: boolean;
}

export function QuizPreview({
  url,
  quiz,
  missingImages,
  audio,
  audioProblem,
  canGenerate,
}: {
  url: string;
  quiz: ResolvedQuiz;
  /** Questions whose image reference leads nowhere. */
  missingImages: string[];
  /** The questions that offer audio, in the quiz's order. */
  audio: PreviewAudio[];
  /** Why the recordings could not be looked up. */
  audioProblem: string | null;
  canGenerate: boolean;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [ready, setReady] = useState<ReadonlySet<number>>(
    () => new Set(audio.filter((entry) => entry.ready).map((entry) => entry.recording)),
  );
  // Counts the generations per recording, so a player that is open gets the new one.
  const [generations, setGenerations] = useState<Record<number, number>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [summary, setSummary] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const recordingOf = new Map(audio.map((entry) => [entry.question, entry.recording]));
  const missing = audio.filter((entry) => !ready.has(entry.recording));
  const busy = progress !== null;
  const question = quiz.questions.find((q) => q.id === selected);
  const recording = selected === null ? undefined : recordingOf.get(selected);

  function setRecordingReady(target: number, isReady: boolean) {
    setReady((prev) => {
      const next = new Set(prev);
      if (isReady) next.add(target);
      else next.delete(target);
      return next;
    });
  }

  /** A later question may have made the recording this one failed to get. */
  function errorOf(questionId: string): string | undefined {
    const target = recordingOf.get(questionId);
    return target !== undefined && ready.has(target) ? undefined : errors[questionId];
  }

  async function generate(entries: PreviewAudio[]) {
    if (busy) return;
    setSummary("");
    setErrors({});
    const made = new Set<number>();
    for (const [done, entry] of entries.entries()) {
      setProgress({ done, total: entries.length });
      // The recording of an earlier question can be this question's too.
      if (made.has(entry.recording)) continue;
      const result = await generatePreviewAudio({ url, questionId: entry.question }).catch(() => ({
        ok: false as const,
        message: "Novedu could not be reached. Please try again.",
      }));
      if (!mounted.current) return;
      if (result.ok) {
        made.add(entry.recording);
        setRecordingReady(entry.recording, true);
        setGenerations((prev) => ({
          ...prev,
          [entry.recording]: (prev[entry.recording] ?? 0) + 1,
        }));
      } else {
        setErrors((prev) => ({ ...prev, [entry.question]: result.message }));
      }
    }
    setProgress(null);
    const failures = entries.filter((entry) => !made.has(entry.recording)).length;
    setSummary(
      failures === 0
        ? "Audio is ready."
        : `Audio for ${failures} of ${entries.length} ${entries.length === 1 ? "question" : "questions"} could not be generated.`,
    );
  }

  /** The player's load also corrects the list: another teacher may have changed it. */
  async function load(questionId: string): Promise<LoadAudioResult> {
    const result = await loadPreviewAudio({ url, questionId });
    const target = recordingOf.get(questionId);
    if (mounted.current && target !== undefined && result.status !== "error") {
      setRecordingReady(target, result.status === "ready");
    }
    return result;
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-lg font-semibold">{quiz.title ?? quiz.id}</h2>
        <span className="text-sm text-foreground/55">
          {quiz.questions.length} {quiz.questions.length === 1 ? "question" : "questions"}
        </span>
        {canGenerate && (busy || missing.length > 0) ? (
          <Button onClick={() => generate(missing)} disabled={busy}>
            {busy ? (
              <>
                <Spinner /> Generating audio…
              </>
            ) : (
              "Generate all audio"
            )}
          </Button>
        ) : null}
        <p role="status" className="text-sm text-foreground/70">
          {progress ? `Question ${progress.done + 1} of ${progress.total}` : summary}
        </p>
      </div>
      {audioProblem ? <FieldError>{audioProblem}</FieldError> : null}

      <div className="grid items-start gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        {/* Narrow screens show the list or the question, wide ones both. */}
        <ol
          aria-label="Questions"
          className={cn("flex flex-col gap-2", question && "max-md:hidden")}
        >
          {quiz.questions.map((entry) => (
            <li key={entry.id}>
              <QuestionButton
                question={entry}
                selected={entry.id === selected}
                imageMissing={missingImages.includes(entry.id)}
                audio={audioState(recordingOf.get(entry.id), ready)}
                error={errorOf(entry.id)}
                onSelect={() => setSelected(entry.id)}
              />
            </li>
          ))}
        </ol>

        {question ? (
          <div className="flex flex-col gap-4">
            <Button
              variant="outline"
              className="self-start md:hidden"
              onClick={() => setSelected(null)}
            >
              Back to all questions
            </Button>
            {missingImages.includes(question.id) ? (
              <FieldError>
                The image of this question was not found. Students see the question without it.
              </FieldError>
            ) : null}
            <PreviewedQuestion
              key={`${question.id} ${recording === undefined ? 0 : (generations[recording] ?? 0)}`}
              question={question}
              loadAudio={load}
            />
            {recording !== undefined && !audioProblem ? (
              <div className="flex flex-wrap items-center gap-3">
                <AudioBadge state={ready.has(recording) ? "ready" : "missing"} />
                {ready.has(recording) ? (
                  <Button
                    variant="destructiveOutline"
                    onClick={() => setConfirmDelete(true)}
                    disabled={busy}
                  >
                    Delete generated audio
                  </Button>
                ) : canGenerate ? (
                  <Button
                    variant="outline"
                    onClick={() => generate(missing.filter((e) => e.question === question.id))}
                    disabled={busy}
                  >
                    Generate audio
                  </Button>
                ) : null}
                {errorOf(question.id) ? <FieldError>{errorOf(question.id)}</FieldError> : null}
              </div>
            ) : null}
          </div>
        ) : (
          <p className="text-sm text-foreground/70 max-md:hidden">
            Select a question to see it as your students do.
          </p>
        )}
      </div>

      {question && recording !== undefined ? (
        <ConfirmDialog
          open={confirmDelete}
          onClose={() => setConfirmDelete(false)}
          title="Delete generated audio"
          confirmLabel="Delete"
          pendingLabel="Deleting"
          destructive
          onConfirm={async () => {
            const result = await deletePreviewAudio({ url, questionId: question.id });
            if (result.ok) setRecordingReady(recording, false);
            return result;
          }}
        >
          Every quiz that speaks the same text with the same voices uses this recording, including
          quizzes of your colleagues. All of them lose the audio until someone generates it again.
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

type AudioState = "ready" | "missing";

function audioState(
  recording: number | undefined,
  ready: ReadonlySet<number>,
): AudioState | undefined {
  if (recording === undefined) return undefined;
  return ready.has(recording) ? "ready" : "missing";
}

function AudioBadge({ state }: { state: AudioState }) {
  return state === "ready" ? (
    <Badge tone="green">Audio ready</Badge>
  ) : (
    <Badge tone="orange">Audio missing</Badge>
  );
}

function QuestionButton({
  question,
  selected,
  imageMissing,
  audio,
  error,
  onSelect,
}: {
  question: ResolvedQuizQuestion;
  selected: boolean;
  imageMissing: boolean;
  audio: AudioState | undefined;
  error: string | undefined;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "true" : undefined}
      onClick={onSelect}
      className={cn(
        cardVariants({ pad: "compact" }),
        "flex w-full cursor-pointer flex-col items-start gap-1.5 text-left hover:border-foreground/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        selected && "border-foreground/60",
      )}
    >
      <span className="font-mono text-xs wrap-anywhere text-foreground/55">{question.id}</span>
      {/* The Markdown source, not rendered: a button must not contain links. */}
      <span className="line-clamp-4 text-sm wrap-anywhere whitespace-pre-line">
        {question.question.trim()}
      </span>
      {question.image || imageMissing || question.comprehension ? (
        <span className="flex flex-wrap gap-1.5">
          {question.image ? <Badge>Image</Badge> : null}
          {imageMissing ? <Badge tone="red">Image missing</Badge> : null}
          {question.comprehension && !audio ? <Badge>Text</Badge> : null}
          {audio ? <AudioBadge state={audio} /> : null}
        </span>
      ) : null}
      {error ? <span className="text-sm text-destructive">{error}</span> : null}
    </button>
  );
}

/** Remounted per question and per new recording, so it starts hidden like a fresh slot. */
function PreviewedQuestion({
  question,
  loadAudio,
}: {
  question: ResolvedQuizQuestion;
  loadAudio: (questionId: string) => Promise<LoadAudioResult>;
}) {
  const [revealed, setRevealed] = useState(false);
  return (
    <QuestionPresentation
      question={question}
      revealed={revealed}
      onReveal={() => setRevealed(true)}
      loadAudio={loadAudio}
    />
  );
}
