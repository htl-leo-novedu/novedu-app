// What the browser may put into a request to the model: the conversation in the Chat
// Completions shape, checked field by field and rebuilt, never forwarded as it came.

import { z } from "zod";
import { MAX_PICTURES } from "../core/command-docs";

/** A conversation longer than this has been replaced by a new one in the browser. */
export const MAX_CONVERSATION_CHARS = 60_000;
export const MAX_AGENTS_MD_CHARS = 20_000;
export const MAX_COMMAND_OUTPUT_CHARS = 4_000;
const MAX_IMAGE_CHARS = 250_000;
/** What a picture counts in the length of a conversation. */
const PICTURE_CHARS = 1_500;

const Call = z.object({ id: z.string().min(1).max(200), command: z.string().max(40_000) });
const Message = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), text: z.string() }),
  z.object({ role: z.literal("agent"), text: z.string(), calls: z.array(Call).max(20) }),
  z.object({ role: z.literal("output"), id: z.string().min(1).max(200), text: z.string() }),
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
    .max(1_000)
    .refine((all) => all.filter((m) => m.role === "photo" && m.image).length <= MAX_PICTURES),
});
export type RobotStepInput = z.infer<typeof RobotStepInput>;

export function conversationChars(messages: RobotMessage[]): number {
  let photos = 0;
  let chars = 0;
  for (const m of messages) {
    if (m.role === "photo") photos++;
    else chars += m.text.length;
    if (m.role === "agent") for (const call of m.calls) chars += call.command.length;
  }
  return chars + photos * 100 + Math.min(photos, MAX_PICTURES) * PICTURE_CHARS;
}

/** One message as the model provider expects it. */
export function toChatMessage(message: RobotMessage): Record<string, unknown> {
  switch (message.role) {
    case "user":
      return { role: "user", content: message.text };
    case "photo": {
      const { name, at, direction, image } = message;
      const text = `[camera] ${name}, taken at ${at.join(",")} looking to ${direction} degrees`;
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
          tool_calls: message.calls.map(({ id, command }) => ({
            id,
            type: "function",
            function: { name: "bash", arguments: JSON.stringify({ command }) },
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
  const calls = (tool_calls ?? []).map((call) => {
    let command = "";
    try {
      const args = JSON.parse(call.function.arguments) as { command?: unknown };
      if (typeof args.command === "string") command = args.command;
    } catch {
      // An unreadable call runs as an empty command; the model sees that and tries again.
    }
    return { id: call.id, command };
  });
  return { text: content ?? "", calls };
}
