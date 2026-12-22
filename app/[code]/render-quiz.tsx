import { Notice } from "@/components/notice";
import { Main, PageBody } from "@/components/page-main";
import { ProblemButton } from "@/components/problem-button";
import type { CodeEntry } from "@/lib/code-store";
import { moodleAvailable } from "@/lib/moodle-config";
import { getOwnTarget } from "@/lib/moodle-store";
import { loadQuiz } from "@/lib/quiz-fetch";
import { resolvePublicQuiz } from "@/lib/quiz-public";
import { getUserSettings } from "@/lib/user-settings-store";
import { QuizRunner } from "./_quiz/quiz-runner";

// The quiz module's student render: load + leniently parse the quiz YAML from the
// code's file_url and ship ONLY the student-facing fields (never the `evaluation`
// grading prompts) to the client runner. The submitAnswer / startDiscussion /
// loadQuizAudio actions and the chat route re-verify the code on every touch; the
// thread token is what loadQuizAudio checks on top. Invoked by the
// thin module switch in app/[code]/page.tsx.
export async function RenderQuiz({
  entry,
  code,
  userId,
  threadId,
  threadToken,
}: {
  entry: CodeEntry;
  code: string;
  userId: string;
  threadId: string;
  threadToken: string;
}) {
  // The user's quiz-save setting only picks what the Finish page shows first;
  // `saveQuizResult` re-reads it inside its transaction. A failed read asks.
  const [loaded, settings, moodle] = await Promise.all([
    loadQuiz(entry.fileUrl),
    getUserSettings(userId),
    moodleHandIn(entry, userId),
  ]);
  if (!loaded.ok) {
    return (
      <Main>
        <Notice heading="This quiz cannot be opened">
          <p>{loaded.message}</p>
          <ProblemButton code={code} className="self-start" />
        </Notice>
      </Main>
    );
  }

  const { quiz } = await resolvePublicQuiz(loaded.quiz, entry.fileUrl);

  return (
    <Main>
      {/* PageBody gives the runner the shared page canvas + window-edge
          scrollbar; the runner column centers itself (block flow). */}
      <PageBody className="block">
        <QuizRunner
          code={code}
          quiz={quiz}
          thread={{ threadId, threadToken }}
          autoSave={settings?.saveQuizResults ?? false}
          moodle={moodle}
        />
      </PageBody>
    </Main>
  );
}

/**
 * Whether a Moodle hand-in is possible here (docs/moodle.md): Moodle available,
 * the code switched on, and a hand-in target of the session user for this code.
 * Only then does the runner keep receipts and show the box. A failed read hides it.
 */
async function moodleHandIn(
  entry: CodeEntry,
  userId: string,
): Promise<{ handedInAt: string | null } | undefined> {
  if (!entry.moodle) return undefined;
  const connection = await moodleAvailable();
  if (!connection) return undefined;
  const target = await getOwnTarget(connection.issuer, userId, entry.code);
  return target ? { handedInAt: target.handedInAt?.toISOString() ?? null } : undefined;
}
