// Collapses the "replayed history" duplicates of a stored conversation. Pure: no
// DB, Mastra or UI imports, so the chat's history load (lib/chat-history.ts) and
// the conversation export (lib/conversation-export.ts) share it.

/**
 * Collapses the replayed history in a stored conversation so each turn shows
 * once. Older conversations were recorded when the browser re-sent the entire
 * conversation on every turn and Mastra stored that re-sent history under fresh
 * ids, so they hold the history many times over: a sequence of telescoping "runs"
 * `R1 ⊂ R2 ⊂ … ⊂ Rk`, each re-sending the whole prefix and appending one new
 * turn. `Rk` is the full, correct conversation.
 *
 * Runs are delimited by the recurrence of the FIRST message (every full-history
 * replay begins with it). A run is dropped only when it is an exact
 * element-wise prefix of the run that follows it — so genuinely different
 * content (e.g. a student who retypes the opening line) is preserved, and a
 * clean conversation with no replay collapses to itself unchanged.
 *
 * `keyOf` is a message's identity by what it shows (role, text, images). It must
 * ignore ids and timestamps: the replayed copies differ in exactly those.
 */
export function collapseReplayedRuns<T>(messages: T[], keyOf: (message: T) => string): T[] {
  const first = messages[0];
  if (first === undefined || messages.length <= 1) return messages;

  const firstKey = keyOf(first);
  // Split into runs at each recurrence of the first message.
  const runs: T[][] = [];
  let current: T[] = [];
  for (const message of messages) {
    if (current.length > 0 && keyOf(message) === firstKey) {
      runs.push(current);
      current = [];
    }
    current.push(message);
  }
  if (current.length > 0) runs.push(current);
  if (runs.length <= 1) return messages;

  const isPrefixOf = (shorter: T[], longer: T[]): boolean => {
    if (shorter.length > longer.length) return false;
    return shorter.every((m, i) => {
      const other = longer[i];
      return other !== undefined && keyOf(m) === keyOf(other);
    });
  };

  // Drop any run wholly contained (as a prefix) in the run that follows it —
  // those are the telescoping replays. Whatever survives is concatenated in
  // order; a non-telescoping conversation keeps all its runs untouched.
  const kept = runs.filter((run, i) => {
    const next = runs[i + 1];
    return !(next && isPrefixOf(run, next));
  });
  return kept.flat();
}
