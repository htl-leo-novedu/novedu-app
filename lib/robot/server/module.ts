import type { CodeModuleDef } from "@/lib/code-modules/registry";
import { RobotDetail } from "../ui/robot-detail";

// The robot's entry in the module registry. No `runtime`: the chat route never serves it,
// the agent's steps go through `robotStep` (./actions.ts). SERVER-ONLY.
export const robotModule: CodeModuleDef = {
  fileKind: "robot",
  renderDetail: (entry) => RobotDetail({ entry }),
};
