import { normalizeBlockText } from "@/lib/youth-protection/rules";

// A blocked message never reaches the model, but a coding agent keeps it and re-sends
// its whole conversation on every request. Without this filter the blocked text would
// reach the model on the next turn, and the block notice would become the "previous
// assistant answer". So the coding proxy drops each assistant message whose text is a
// block notice, together with the user message right before it
// (docs/youth-protection.md). The chat needs none of this: it sends only the new
// message, and nothing of a blocked exchange is stored.
//
// Pure and shape-agnostic: the caller passes its message type with two accessors.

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
