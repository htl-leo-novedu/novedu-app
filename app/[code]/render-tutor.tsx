import { Notice } from "@/components/notice";
import { Main } from "@/components/page-main";
import { ErrorList, WarningList } from "@/components/validation-result";
import { serverYamlFetcher } from "@/lib/app-hosted-fetcher";
import type { CodeEntry } from "@/lib/code-store";
import { mediaEnabled } from "@/lib/media-generation";
import { buildRuntimeHeaders } from "@/lib/runtime-headers";
import { historyEnabled } from "@/lib/tutor-history-gate";
import { loadAndBuildTutorPrompt, sampleExampleQuestions } from "@/lib/tutors";
import { getUserSettings } from "@/lib/user-settings-store";
import { TutorNewChat } from "../_tutor/tutor-new-chat";
import { TutorChat } from "../tutor-chat";

// The tutor module's student render: load + build the tutor prompt from the
// code's file_url (deliberately uncached so YAML edits show immediately; an
// app-hosted file is read from the database, never a loopback fetch), then
// render the chat. A build failure shows the validation errors. Invoked by the
// thin module switch in app/[code]/page.tsx.
//
// Which chat: the user's "New chat (preview)" setting picks Novedu's new chat
// (app/_tutor/tutor-new-chat.tsx, docs/chat.md) over the CopilotKit one. A failed
// settings read falls back to the default, the CopilotKit chat.
export async function RenderTutor({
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
  const [result, settings] = await Promise.all([
    serverYamlFetcher().then((fetcher) => loadAndBuildTutorPrompt(entry.fileUrl, fetcher)),
    getUserSettings(userId),
  ]);
  if (!result.ok) {
    return (
      <Main>
        <Notice heading="This tutor cannot be loaded">
          <p>
            The tutor behind this code failed validation. Ask your teacher to check the tutor
            definition.
          </p>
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
  // The board pane only for a tutor granted the `board` tool.
  const board = result.tools.includes("board");
  const exampleQuestions = sampleExampleQuestions(result.exampleQuestions);

  if (settings?.newChat) {
    return (
      <Main>
        <TutorNewChat
          code={code}
          threadId={threadId}
          threadToken={threadToken}
          imageInput={result.imageInput}
          title={result.title}
          description={result.description}
          exampleQuestions={exampleQuestions}
          historyEnabled={history}
          media={result.tools.includes("create_media") && mediaEnabled()}
          board={board}
        />
      </Main>
    );
  }

  return (
    <Main>
      <TutorChat
        code={code}
        threadId={threadId}
        // The runtime re-checks both headers server-side on every request — the
        // code gates access, the token proves the thread belongs to this user.
        runtimeHeaders={buildRuntimeHeaders(code, threadToken)}
        imageInput={result.imageInput}
        title={result.title}
        description={result.description}
        exampleQuestions={exampleQuestions}
        historyEnabled={history}
        board={board}
      />
    </Main>
  );
}
