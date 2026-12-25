import { Notice } from "@/components/notice";
import { Main } from "@/components/page-main";
import { ProblemButton } from "@/components/problem-button";
import type { CodeEntry } from "@/lib/code-store";
import { robotPublic } from "../activity/schema";
import { loadRobot, modelUrls } from "../server/fetch";
import { RobotLoader } from "./robot-loader";

// The student page of a robot code. The browser gets the whole activity except the model.
export async function RenderRobot({
  entry,
  code,
  userId,
}: {
  entry: CodeEntry;
  code: string;
  userId: string;
}) {
  const loaded = await loadRobot(entry.fileUrl);
  if (!loaded.ok) {
    return (
      <Main>
        <Notice heading="Activity unavailable">
          <p>{loaded.message}</p>
        </Notice>
        <ProblemButton code={code} className="self-center" />
      </Main>
    );
  }
  const activity = robotPublic(loaded.robot, await modelUrls(loaded.robot, entry.fileUrl));
  return (
    <Main>
      <RobotLoader activity={activity} code={code} userId={userId} />
    </Main>
  );
}
