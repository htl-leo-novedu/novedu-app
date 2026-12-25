import { Notice } from "@/components/notice";
import { type CodeEntry, effectiveLlm } from "@/lib/code-store";
import type { RobotAccess } from "../activity/schema";
import { loadRobot, modelUrls } from "../server/fetch";

const ACCESS_LABELS: Record<RobotAccess, string> = {
  tools: "tool calls",
  cli: "the command robot in its shell",
  node: "JavaScript with the robot library",
};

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
  const access = robot.robot_access.map((way) => ACCESS_LABELS[way]).join(", ");
  const urls = await modelUrls(robot, entry.fileUrl);
  const missing = robot.world.models.filter((_, i) => !urls[i]).map(({ src }) => src);
  return (
    <div className="flex flex-col gap-3 text-sm">
      <p>
        The robot uses <strong>{llm.model}</strong>
        {llm.reasoning ? ` with reasoning effort ${llm.reasoning}` : ""}. A mission may take{" "}
        {robot.mission_minutes} minutes.
      </p>
      <p>
        The agent reaches the robot through {access}. The robot{" "}
        {robot.turn_on_spot
          ? "can turn on the spot"
          : "steers like a car and cannot turn on the spot"}
        .{robot.night ? " It is night on the site, and the robot has a light." : null}
      </p>
      {missing.length > 0 ? (
        <Notice heading="3D model missing">
          <p>
            There is no 3D model with the name {missing.join(", ")} under Images. The robot&apos;s
            pictures show a plain obstacle instead.
          </p>
        </Notice>
      ) : null}
      <p className="text-foreground/70">
        Students&apos; files, conversations and results stay in their own browser. Novedu does not
        store them, so there is nothing to review here.
      </p>
    </div>
  );
}
