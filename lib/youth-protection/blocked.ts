import { normalizeBlockText } from "@/lib/youth-protection/rules";

// A blocked message never reaches the model and nothing of it is stored, but the
// client keeps it: CopilotKit re-sends its whole history (the `@ag-ui/mastra` bridge
// passes on every message memory does not hold yet), and a coding agent re-sends its
// conversation on every request. Without this filter the blocked text would reach the
// model on the next turn, and the block notice would become the "previous assistant
// answer". So every hook drops each assistant message whose text is a block notice,
// together with the user message right before it (docs/youth-protection.md).
//
// Pure and shape-agnostic: the Mastra processor and the coding proxy pass their own
// message type with two accessors.

export interface MessageView<T> {
  role(message: T): string;
  text(message: T): string;
}

/** The messages without blocked exchanges; the SAME array when there is none. */
export function dropBlockedExchanges<T>(
  messages: readonly T[],
  view: MessageView<T>,
  texts: ReadonlySet<string>,
): readonly T[] {
  const isNotice = (message: T) =>
    view.role(message) === "assistant" && texts.has(normalizeBlockText(view.text(message)));
  if (!messages.some(isNotice)) return messages;
  const kept: T[] = [];
  for (const message of messages) {
    if (!isNotice(message)) {
      kept.push(message);
      continue;
    }
    const before = kept.at(-1);
    if (before !== undefined && view.role(before) === "user") kept.pop();
  }
  return kept;
}
