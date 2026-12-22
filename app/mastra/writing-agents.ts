import { Agent } from "@mastra/core/agent";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { WRITING_CONTEXT, WRITING_DRAFT } from "@/lib/llm-context";
import { computeTextStats } from "@/lib/writing-stats";
import { chatMemory, contextInstructions, contextModel } from "./agent-context";
import { reasoningStrippingProcessor } from "./reasoning-processor";
import { youthProtectionProcessor } from "./youth-protection-processor";

// The agent that backs the Writing feature's feedback chat. It is configured
// ENTIRELY per request from values the caller places on the `RequestContext` (the
// activity's provider + model, and the teacher's system prompt) under
// `WRITING_CONTEXT` (lib/llm-context.ts).
//
// The agent has NO write/edit tool — it is read-only BY CONSTRUCTION. The only
// tool it can call is `getCurrentText`, which returns the student's draft as the
// browser sent it with the message; nothing can change the student's text.
//
// SERVER-ONLY: resolves models through the `lib/llm` seam.

/**
 * The student's draft with its live statistics, so the assistant can also check a
 * prompt's length requirements. It takes no parameters. `POST /api/chat` puts the
 * draft that came with the message on the request context (docs/writing.md).
 */
export const getCurrentTextTool = createTool({
  id: "getCurrentText",
  description:
    "Returns the student's current Markdown draft from the editor together with live length statistics: text, charactersIncludingWhitespace, charactersExcludingWhitespace, words, and paragraphs (use these to check length requirements). Read-only — you cannot change the text.",
  inputSchema: z.object({}),
  execute: async (_input, context) => {
    const draft = context?.requestContext?.get(WRITING_DRAFT);
    const text = typeof draft === "string" ? draft : "";
    return { text, ...computeTextStats(text) };
  },
});

// The feedback chat. Memory-backed exactly like `tutorAgent` and the quiz
// discussion agent (recent-message window, no semantic recall) so a thread
// persists and earlier turns reach the model through the recalled window. The
// chat route sets the system prompt (the activity's `instructions`) and
// model, and scopes memory to `resourceId = the code`.
export const writingAgent = new Agent({
  id: "writing",
  name: "Writing",
  instructions: contextInstructions(WRITING_CONTEXT),
  model: contextModel(WRITING_CONTEXT),
  tools: { getCurrentText: getCurrentTextTool },
  memory: chatMemory(),
  // Reasoning is a live-only artefact: this drops it after the response has
  // streamed and before memory persists the turn (app/mastra/reasoning-processor.ts).
  outputProcessors: [reasoningStrippingProcessor],
  // Every new student message is screened before the model sees it
  // (app/mastra/youth-protection-processor.ts).
  inputProcessors: [youthProtectionProcessor("writing")],
});
