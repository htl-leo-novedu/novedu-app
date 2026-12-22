import { Notice } from "@/components/notice";
import { Main } from "@/components/page-main";
import { ProblemButton } from "@/components/problem-button";
import type { CodeEntry } from "@/lib/code-store";
import { buildRuntimeHeaders } from "@/lib/runtime-headers";
import { getSession } from "@/lib/session";
import { loadWriting } from "@/lib/writing-fetch";
import { getSubmission } from "@/lib/writing-store";
import { toPublicWriting } from "@/lib/writing-yaml";
import { WritingSurface } from "./_writing/writing-surface";

// The writing module's student render: load + leniently parse the writing YAML
// from the code's file_url (uncached, so YAML edits show immediately) and ship
// ONLY the student-facing fields (never the teacher's `instructions` or the
// `model`) to the client surface. The `anonymous` flag is read LIVE from the
// loaded writing; when the activity is NOT anonymous, the student's previously
// saved text is prefilled from `novedu_writing_submissions`. The saveWriting
// action and the chat route re-verify the code on every touch. Invoked by the
// thin module switch in app/[code]/page.tsx.
export async function RenderWriting({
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
  const loaded = await loadWriting(entry.fileUrl);
  if (!loaded.ok) {
    return (
      <Main>
        <Notice heading="This writing activity cannot be opened">
          <p>{loaded.message}</p>
          <ProblemButton code={code} className="self-start" />
        </Notice>
      </Main>
    );
  }

  // `anonymous` is read LIVE from the loaded YAML (writing DEFAULTS to false).
  // Only an attributed activity prefills + saves; an anonymous one stores nothing
  // and shows no Save button. The session user id is `novedu_user.id`.
  const { anonymous } = loaded.writing;
  let initialText = "";
  if (!anonymous) {
    const session = await getSession();
    const userId = session?.user?.id;
    if (userId) {
      const submission = await getSubmission(code, userId);
      if (submission) initialText = submission.text;
    }
  }

  return (
    <Main>
      <WritingSurface
        code={code}
        threadId={threadId}
        // The runtime re-checks both headers server-side on every request — the
        // code gates access, the token proves the thread belongs to this user.
        runtimeHeaders={buildRuntimeHeaders(code, threadToken)}
        writing={toPublicWriting(loaded.writing)}
        anonymous={anonymous}
        initialText={initialText}
      />
    </Main>
  );
}
