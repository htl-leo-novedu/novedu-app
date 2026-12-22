import { PinoLogger, type PinoLoggerOptions } from "@mastra/loggers";
import { describeError } from "@/lib/content-free-error";

// Mastra's logger, without conversation content. Mastra logs a failed model call with
// the provider's whole error (the request body with the student's message included)
// and a failed step with the error's text in the log message itself, and the
// container's output is kept in Log Analytics. So every entry passes through here
// first (docs/telemetry.md, "Privacy invariant"):
//
// - the message keeps its fixed part, up to the first ": " or line break;
// - of the fields, numbers, booleans, described errors and the identifiers below
//   stay. Any other field is dropped, so a field a new Mastra version adds is not
//   logged until it is listed here.

const IDENTIFIERS = new Set([
  "agent",
  "agentId",
  "component",
  "modelId",
  "processorId",
  "provider",
  "runId",
  "stepId",
  "threadId",
  "toolName",
  "workflowId",
]);

const ERROR_KEYS = new Set(["cause", "err", "error"]);

function contentFreeFields(args: unknown): Record<string, unknown> {
  if (args instanceof Error) return { error: describeError(args) };
  if (typeof args !== "object" || args === null) return {};
  const fields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(args)) {
    if (value instanceof Error || (ERROR_KEYS.has(key) && value)) {
      fields[key] = describeError(value);
    } else if (typeof value === "number" || typeof value === "boolean") {
      fields[key] = value;
    } else if (typeof value === "string" && IDENTIFIERS.has(key)) {
      fields[key] = value;
    }
  }
  return fields;
}

function withoutContent(logger: PinoLogger): PinoLogger {
  for (const level of ["debug", "info", "warn", "error"] as const) {
    const write = logger[level].bind(logger);
    logger[level] = (message, args) =>
      write(String(message).replace(/(: |\n)[\s\S]*$/, ""), contentFreeFields(args));
  }
  // Mastra logs through children bound to a component.
  const child = logger.child.bind(logger);
  logger.child = (bindings) => withoutContent(child(contentFreeFields(bindings)));
  return logger;
}

export function createMastraLogger(options: PinoLoggerOptions = {}): PinoLogger {
  return withoutContent(new PinoLogger({ name: "Mastra", level: "info", ...options }));
}
