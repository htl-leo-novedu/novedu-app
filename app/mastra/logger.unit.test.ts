import { Writable } from "node:stream";
import { Agent } from "@mastra/core/agent";
import type { LoggerTransport } from "@mastra/core/logger";
import { Mastra } from "@mastra/core/mastra";
import { APICallError } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMastraLogger } from "./logger";

// The container's output is kept in Log Analytics, so nothing Mastra logs may carry
// what a student wrote (docs/telemetry.md, "Privacy invariant").

const SECRET = "my secret question";

function capture() {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _encoding, done) {
      lines.push(String(chunk));
      done();
    },
  });
  const logger = createMastraLogger({
    overrideDefaultTransports: true,
    transports: { default: stream as unknown as LoggerTransport },
  });
  return { logger, output: () => lines.join("") };
}

function providerError() {
  return new APICallError({
    message: `model rejected: ${SECRET}`,
    url: "https://provider.example/chat",
    requestBodyValues: { messages: [{ role: "user", content: SECRET }] },
    responseBody: SECRET,
    statusCode: 400,
    isRetryable: false,
  });
}

afterEach(() => vi.restoreAllMocks());

describe("createMastraLogger", () => {
  it("keeps what identifies a failed call and drops the request", () => {
    const { logger, output } = capture();
    logger.error("Upstream LLM API error", {
      error: providerError(),
      runId: "run-1",
      modelId: "some/model",
      messages: [SECRET],
      text: SECRET,
    });
    expect(output()).not.toContain(SECRET);
    expect(JSON.parse(output())).toMatchObject({
      msg: "Upstream LLM API error",
      runId: "run-1",
      modelId: "some/model",
      error: { type: "AI_APICallError", statusCode: 400 },
    });
  });

  it("cuts an error text out of the message, in a child logger too", () => {
    const { logger, output } = capture();
    const child = logger.child({ component: "AGENT" });
    child.error(`Error executing step s1: Error: ${SECRET}\n    at x (y.js:1:1)`);
    child.error("consumeStream error", new Error(SECRET));
    expect(output()).not.toContain(SECRET);
    expect(output()).toContain("Error executing step s1");
    expect(output()).toContain('"component":"AGENT"');
  });

  it("stays content-free when an agent's model call fails", async () => {
    const { logger, output } = capture();
    const consoles = (["log", "info", "warn", "error"] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation(() => {}),
    );
    const agent = new Agent({
      id: "a",
      name: "a",
      instructions: "Help.",
      maxRetries: 0,
      model: new MockLanguageModelV3({
        doStream: async () => {
          throw providerError();
        },
      }),
    });
    const mastra = new Mastra({ agents: { a: agent }, logger });
    const stream = await mastra.getAgent("a").stream(SECRET);
    await stream.consumeStream().catch(() => {});
    expect(output()).toContain("AI_APICallError");
    expect(output()).not.toContain(SECRET);
    expect(JSON.stringify(consoles.flatMap((spy) => spy.mock.calls))).not.toContain(SECRET);
  });
});
