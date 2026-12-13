import { BackLink } from "@/components/back-link";
import { paramValue } from "@/components/list/url";
import { Main, PageBody } from "@/components/page-main";
import { requireTeacherPage } from "@/components/require-teacher-page";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { parseActivityUrl } from "@/lib/code-store";
import type { ParamRecord } from "@/lib/db/paging";
import { loadQuiz } from "@/lib/quiz-fetch";
import { resolvePublicQuiz } from "@/lib/quiz-public";
import { speechGenerationEnabled } from "@/lib/speech/config";
import { audioQuestions } from "@/lib/speech/quiz-audio";
import { type PreviewAudio, QuizPreview } from "./quiz-preview";

// Teacher-only: Preview Quiz Questions (docs/files.md). `?url=` names the quiz, whether a
// file saved in Novedu or a YAML published elsewhere; without it the page is just the
// form. Opening it reads the quiz and looks which recordings exist. It never generates
// audio and leaves no trace of an attempt.
export default async function PreviewQuizPage({
  searchParams,
}: {
  searchParams: Promise<ParamRecord>;
}) {
  // Before any fetch: the URL is the visitor's own input.
  const denied = await requireTeacherPage();
  if (denied) return denied;

  const url = paramValue(await searchParams, "url");
  const preview = url ? await loadPreview(url) : null;

  return (
    <Main>
      <PageBody>
        <div>
          <BackLink href="/files">Back to files</BackLink>
          <h1 className="text-xl font-bold">Preview Quiz Questions</h1>
        </div>
        {/* A plain GET form: another quiz is a new page, so nothing of the previous
            preview, such as a running generation, survives. */}
        <form action="/files/preview" className="flex flex-wrap items-end gap-2">
          <Field className="min-w-0 flex-1 basis-72">
            <FieldLabel htmlFor="preview-url">Quiz YAML URL</FieldLabel>
            <Input
              id="preview-url"
              name="url"
              type="text"
              inputMode="url"
              required
              defaultValue={url}
              placeholder="https://…"
            />
          </Field>
          <Button type="submit">Load quiz</Button>
        </form>
        {preview && !preview.ok ? <FieldError>{preview.message}</FieldError> : null}
        {preview?.ok ? <QuizPreview key={preview.props.url} {...preview.props} /> : null}
      </PageBody>
    </Main>
  );
}

async function loadPreview(url: string) {
  const source = parseActivityUrl(url);
  if (!source.ok) return source;
  const loaded = await loadQuiz(source.url);
  if (!loaded.ok) return { ok: false as const, message: loaded.message };

  const [{ quiz, missingImages }, states] = await Promise.all([
    resolvePublicQuiz(loaded.quiz, source.url),
    audioQuestions(loaded.quiz),
  ]);

  // Questions with the same speech share one recording. The browser gets a number per
  // recording instead of its file name.
  const audio: PreviewAudio[] = [];
  const recordings = new Map<string, number>();
  for (const { question, status, key } of states.ok ? states.questions : []) {
    const recording = recordings.get(key) ?? recordings.size;
    recordings.set(key, recording);
    audio.push({ question, recording, ready: status === "cached" });
  }

  return {
    ok: true as const,
    props: {
      url: source.url,
      quiz,
      missingImages,
      audio,
      audioProblem: states.ok ? null : states.message,
      canGenerate: states.ok && speechGenerationEnabled(),
    },
  };
}
