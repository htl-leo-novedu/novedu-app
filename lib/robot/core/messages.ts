// What the browser may put into a request to the model: the conversation in the Chat
// Completions shape, checked field by field and rebuilt, never forwarded as it came.

import { z } from "zod";
import { MAX_PICTURES, photoCaption } from "@/robot-package/src/core/commands";

/** A conversation longer than this has been replaced by a new one in the browser. */
export const MAX_CONVERSATION_CHARS = 60_000;
export const MAX_AGENTS_MD_CHARS = 20_000;
export const MAX_COMMAND_OUTPUT_CHARS = 4_000;
const MAX_IMAGE_CHARS = 250_000;
/** What a picture counts in the length of a conversation. */
const PICTURE_CHARS = 1_500;
/**
 * What every message counts besides its text, so that a conversation of very short ones is
 * full long before it has MAX_MESSAGES.
 */
const MESSAGE_CHARS = 75;
const MAX_MESSAGES = 1_000;
const MAX_CALLS = 20;

const CallId = z.string().min(1).max(200);
const Call = z.union([
  /** A command for the shell. */
  z.strictObject({ id: CallId, command: z.string().max(40_000) }),
  /** A tool that reaches the robot without the shell. */
  z.strictObject({
    id: CallId,
    tool: z.string().regex(/^[\w-]{1,64}$/),
    args: z.record(z.string().max(64), z.json()),
  }),
]);
const Message = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), text: z.string() }),
  z.object({ role: z.literal("agent"), text: z.string(), calls: z.array(Call).max(MAX_CALLS) }),
  z.object({ role: z.literal("output"), id: CallId, text: z.string() }),
  z.object({
    role: z.literal("photo"),
    name: z.string().regex(/^photo-\d{1,6}$/),
    at: z.tuple([z.number(), z.number()]),
    direction: z.number(),
    /** Missing in the browser's own history, and for a picture the agent no longer sees. */
    image: z
      .string()
      .max(MAX_IMAGE_CHARS)
      .regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/)
      .optional(),
  }),
]);
export type RobotCall = z.infer<typeof Call>;
export type RobotMessage = z.infer<typeof Message>;

export const RobotStepInput = z.object({
  code: z.string().max(100),
  agentsMd: z.string().max(MAX_AGENTS_MD_CHARS),
  messages: z
    .array(Message)
    .min(1)
    .max(MAX_MESSAGES)
    .refine((all) => all.filter((m) => m.role === "photo" && m.image).length <= MAX_PICTURES),
});
export type RobotStepInput = z.infer<typeof RobotStepInput>;

/** What the provider counted for one step. `input` includes `cached`. */
export interface StepTokens {
  input: number;
  cached: number;
  output: number;
}
/** The sum over a mission. `toolCalls` are the commands and tools the agent used, one for
 * each entry in the chat; missing in results the browser kept from before they were counted. */
export type MissionTokens = StepTokens & { toolCalls?: number };
export const NO_TOKENS: MissionTokens = { toolCalls: 0, input: 0, cached: 0, output: 0 };

export const addTokens = (sum: MissionTokens, step: StepTokens): MissionTokens => ({
  ...sum,
  input: sum.input + step.input,
  cached: sum.cached + step.cached,
  output: sum.output + step.output,
});

export function conversationChars(messages: RobotMessage[]): number {
  let photos = 0;
  let chars = messages.length * MESSAGE_CHARS;
  for (const m of messages) {
    if (m.role === "photo") photos++;
    else chars += m.text.length;
    if (m.role !== "agent") continue;
    for (const call of m.calls) {
      chars += "tool" in call ? JSON.stringify(call).length : call.command.length;
    }
  }
  return chars + photos * 100 + Math.min(photos, MAX_PICTURES) * PICTURE_CHARS;
}

/** One message as the model provider expects it. */
export function toChatMessage(message: RobotMessage): Record<string, unknown> {
  switch (message.role) {
    case "user":
      return { role: "user", content: message.text };
    case "photo": {
      const { image } = message;
      const text = `[camera] ${photoCaption(message)} degrees`;
      if (!image) return { role: "user", content: `${text}: too old, no longer visible` };
      return {
        role: "user",
        content: [
          { type: "text", text },
          { type: "image_url", image_url: { url: image } },
        ],
      };
    }
    case "output":
      return { role: "tool", tool_call_id: message.id, content: message.text };
    case "agent":
      return {
        role: "assistant",
        content: message.text || null,
        ...(message.calls.length > 0 && {
          tool_calls: message.calls.map((call) => ({
            id: call.id,
            type: "function",
            function:
              "tool" in call
                ? { name: call.tool, arguments: JSON.stringify(call.args) }
                : { name: "bash", arguments: JSON.stringify({ command: call.command }) },
          })),
        }),
      };
  }
}

const Completion = z.object({
  choices: z
    .array(
      z.object({
        message: z.object({
          content: z.string().nullish(),
          tool_calls: z
            .array(
              z.object({
                id: z.string(),
                function: z.object({ name: z.string(), arguments: z.string() }),
              }),
            )
            .nullish(),
        }),
      }),
    )
    .min(1),
});

/** The model's answer, or null when it is not a usable completion. */
export function fromCompletion(body: string): { text: string; calls: RobotCall[] } | null {
  let json: unknown;
  try {
    json = JSON.parse(body);
  } catch {
    return null;
  }
  const parsed = Completion.safeParse(json);
  if (!parsed.success) return null;
  const { content, tool_calls } = parsed.data.choices[0]?.message ?? {};
  // More than MAX_CALLS could not be sent back; the model repeats what is missing.
  const calls = (tool_calls ?? [])
    .slice(0, MAX_CALLS)
    .map(({ id, function: { name, arguments: raw } }): RobotCall => {
      // Unreadable arguments count as none; the model sees what is missing and tries again.
      let args: unknown;
      try {
        args = JSON.parse(raw);
      } catch {
        args = {};
      }
      if (name === "bash") {
        const { command } = (args ?? {}) as { command?: unknown };
        return { id, command: typeof command === "string" ? command : "" };
      }
      const call = Call.safeParse({ id, tool: name, args });
      return call.success ? call.data : { id, tool: "unknown", args: {} };
    });
  return { text: content ?? "", calls };
}
