// What a caught error may say in a server log: which kind it is, where it was thrown
// and its codes, never its text. A provider error carries the whole request (the
// student's message, `requestBodyValues`), a database error the statement's
// parameters, and both may quote them in the message and at the top of the stack
// (docs/telemetry.md, "Privacy invariant").

/** The "    at …" lines of a stack, without the message that precedes them. */
export function stackFrames(error: { message?: string; stack?: string }): string {
  const stack = error.stack ?? "";
  const message = error.message ?? "";
  // The "Name: message" header may span several lines: skip past the message first.
  const at = message ? stack.indexOf(message) : -1;
  return (at < 0 ? stack : stack.slice(at + message.length))
    .split("\n")
    .filter((line) => /^\s+at /.test(line))
    .join("\n");
}

/** An error code or id, never a sentence. */
const CODE = /^[\w.-]{1,80}$/;

function code(value: unknown): string | number | undefined {
  return typeof value === "number" || (typeof value === "string" && CODE.test(value))
    ? value
    : undefined;
}

const MAX_CAUSES = 4;

/** The loggable description of a caught error, its causes included. */
export function describeError(error: unknown, depth = 0): Record<string, unknown> {
  if (typeof error !== "object" || error === null) return { type: typeof error };
  const e = error as Record<string, unknown>;
  // The AI SDK's retry error keeps the last attempt's error beside `cause`.
  const cause = e.cause ?? e.lastError;
  const described = {
    type: code(e.name) ?? "object",
    id: code(e.id),
    code: code(e.code),
    statusCode: code(e.statusCode),
    messageLength: typeof e.message === "string" ? e.message.length : undefined,
    cause: cause && depth < MAX_CAUSES ? describeError(cause, depth + 1) : undefined,
    stack: error instanceof Error ? stackFrames(error) : undefined,
  };
  return Object.fromEntries(Object.entries(described).filter(([, value]) => value !== undefined));
}
