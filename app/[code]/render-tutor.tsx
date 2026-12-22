import { Notice } from "@/components/notice";
import { Main } from "@/components/page-main";
import { ProblemButton } from "@/components/problem-button";
import { ErrorList, WarningList } from "@/components/validation-result";
import { serverYamlFetcher } from "@/lib/app-hosted-fetcher";
import type { CodeEntry } from "@/lib/code-store";
import { mediaEnabled } from "@/lib/media-generation";
import { historyEnabled } from "@/lib/tutor-history-gate";
import { loadAndBuildTutorPrompt, sampleExampleQuestions } from "@/lib/tutors";
import { TutorChat } from "../_tutor/tutor-chat";

// The tutor module's student render: load + build the tutor prompt from the
// code's file_url (deliberately uncached so YAML edits show immediately; an
// app-hosted file is read from the database, never a loopback fetch), then
// render the chat. A build failure shows the validation errors. Invoked by the
// thin module switch in app/[code]/page.tsx.
export async function RenderTutor({
  entry,
  code,
  threadId,
  threadToken,
}: {
  entry: CodeEntry;
  code: string;
  threadId: string;
  threadToken: string;
}) {
  const result = await loadAndBuildTutorPrompt(entry.fileUrl, await serverYamlFetcher());
  if (!result.ok) {
    return (
      <Main>
        <Notice heading="This tutor cannot be loaded">
          <p>
            The tutor behind this code failed validation. Ask your teacher to check the tutor
            definition.
          </p>
          <ProblemButton code={code} className="self-start" />
        </Notice>
        <div className="shrink-0 overflow-y-auto px-5 pb-5">
          {result.warnings.length > 0 ? <WarningList warnings={result.warnings} /> : null}
          <ErrorList errors={result.errors} />
        </div>
      </Main>
    );
  }

  // "Previous conversations" only when BOTH copies of the flag are false: the
  // frozen one on the code row and the live one from the YAML this render already
  // built (lib/tutor-history-gate.ts).
  const history = historyEnabled(entry.anonymous, result.anonymous);
  const exampleQuestions = sampleExampleQuestions(result.exampleQuestions);

  return (
    <Main>
      <TutorChat
        code={code}
        threadId={threadId}
        threadToken={threadToken}
        imageInput={result.imageInput}
        title={result.title}
        description={result.description}
        exampleQuestions={exampleQuestions}
        historyEnabled={history}
        media={result.tools.includes("create_media") && mediaEnabled()}
        board={result.tools.includes("board")}
      />
    </Main>
  );
}
