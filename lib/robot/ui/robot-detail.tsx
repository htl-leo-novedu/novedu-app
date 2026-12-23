import { Notice } from "@/components/notice";
import { type CodeEntry, effectiveLlm } from "@/lib/code-store";
import { loadRobot } from "../server/fetch";

// The teacher's body of /codes/[code]: the settings only. What students do stays in their
// browsers, so there is nothing about them to show.
export async function RobotDetail({ entry }: { entry: CodeEntry }) {
  const loaded = await loadRobot(entry.fileUrl);
  if (!loaded.ok) {
    return (
      <Notice heading="Activity unavailable">
        <p>{loaded.message}</p>
      </Notice>
    );
  }
  const { robot } = loaded;
  const llm = effectiveLlm(entry, robot.llm);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        The robot uses <strong>{llm.model}</strong>
        {llm.reasoning ? ` with reasoning effort ${llm.reasoning}` : ""}. A mission may take{" "}
        {robot.mission_minutes} minutes.
      </p>
      <p className="text-foreground/70">
        Students&apos; files, conversations and results stay in their own browser. Novedu does not
        store them, so there is nothing to review here.
      </p>
    </div>
  );
}
