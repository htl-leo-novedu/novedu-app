"use server";

import { after } from "next/server";
import { verifyStudentActivity } from "@/lib/activity-gate";
import { effectiveLlm } from "@/lib/code-store";
import { extractCodingUsage } from "@/lib/coding-proxy";
import { resolveChatEndpoint } from "@/lib/llm/endpoint";
import { recordError } from "@/lib/telemetry";
import { recordLlmUsage, recordUserMessage } from "@/lib/usage-store";
import { blockMessageOf, screen } from "@/lib/youth-protection/screen";
import {
  conversationChars,
  fromCompletion,
  MAX_CONVERSATION_CHARS,
  type RobotCall,
  RobotStepInput,
  type StepTokens,
  toChatMessage,
} from "../core/messages";
import { loadRobot } from "./fetch";
import { agentTools, robotSystemPrompt } from "./prompt";

// One step of the agent in the robot: the conversation goes to the model, its text and
// its next calls come back. The calls run in the student's browser, which then asks for the
// next step. The code is re-checked on every step, the model and its tools come from the
// activity, and nothing is stored.

/** `tokens` is missing when the model did not answer or its provider did not count. */
export type RobotStepResult = { tokens?: StepTokens } & (
  | { ok: true; text: string; calls: RobotCall[] }
  | { ok: false; reason: "blocked" | "refused" | "failed"; message: string }
);

const TIMEOUT_MS = 90_000;
const MAX_OUTPUT_TOKENS = 6_000;

const failed = (message: string): RobotStepResult => ({ ok: false, reason: "failed", message });

export async function robotStep(input: RobotStepInput): Promise<RobotStepResult> {
  const parsed = RobotStepInput.safeParse(input);
  if (!parsed.success || conversationChars(parsed.data.messages) > MAX_CONVERSATION_CHARS) {
    return { ok: false, reason: "refused", message: "This message cannot be sent." };
  }
  const { messages, agentsMd } = parsed.data;

  const gate = await verifyStudentActivity(parsed.data.code, "robot");
  if (!gate.ok) return { ok: false, reason: "refused", message: gate.message };
  const { userId, entry } = gate;
  const loaded = await loadRobot(entry.fileUrl);
  if (!loaded.ok) return { ok: false, reason: "refused", message: loaded.message };

  // A user message at the end starts a turn. It is screened together with AGENTS.md,
  // which reaches the model with every step.
  const last = messages.at(-1);
  if (last?.role === "user") {
    const previous = messages.findLast((m) => m.role === "agent" && m.text !== "");
    const texts = [last.text, ...(agentsMd.trim() ? [agentsMd] : [])];
    const results = await Promise.all(
      texts.map((text, i) =>
        screen({
          text,
          previous: i === 0 && previous?.role === "agent" ? previous.text : undefined,
          surface: "coding",
          code: entry.code,
        }),
      ),
    );
    const blocked = results.map(blockMessageOf).find((message) => message !== null);
    if (blocked) return { ok: false, reason: "blocked", message: blocked };
    after(() => recordUserMessage({ code: entry.code, module: "robot", userId }));
  }

  const llm = effectiveLlm(entry, loaded.robot.llm);
  try {
    const endpoint = resolveChatEndpoint(llm.provider);
    const response = await fetch(endpoint.url, {
      method: "POST",
      headers: {
        Authorization: await endpoint.authHeader(),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(
        endpoint.adaptBody({
          model: llm.model,
          ...(llm.reasoning && { reasoning_effort: llm.reasoning }),
          max_tokens: MAX_OUTPUT_TOKENS,
          tools: agentTools(loaded.robot),
          messages: [
            { role: "system", content: robotSystemPrompt(agentsMd, loaded.robot) },
            ...messages.map(toChatMessage),
          ],
        }),
      ),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = await response.text();
    if (!response.ok) {
      recordError(new Error(`robot step: the provider answered ${response.status}`), {
        "novedu.area": "robot",
      });
      return failed("The agent's model did not answer.");
    }
    const usage = extractCodingUsage(body, false);
    const answer = fromCompletion(body);
    if (usage) {
      after(() =>
        recordLlmUsage({
          code: entry.code,
          module: "robot",
          userId,
          provider: llm.provider,
          model: llm.model,
          inputNew: Math.max(0, usage.inputTokens - usage.cachedInputTokens),
          inputCached: usage.cachedInputTokens,
          output: usage.outputTokens,
          toolCalls: answer?.calls.length ?? 0,
        }),
      );
    }
    const tokens = usage
      ? {
          input: usage.inputTokens,
          cached: usage.cachedInputTokens,
          output: usage.outputTokens,
        }
      : undefined;
    if (!answer) {
      return { ...failed("The agent's model gave an answer that cannot be read."), tokens };
    }
    return { ok: true, ...answer, tokens };
  } catch (error) {
    recordError(error, { "novedu.area": "robot" });
    return failed("The agent's model cannot be reached.");
  }
}
