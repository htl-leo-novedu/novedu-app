// Novedu's fake LLM: an OpenAI-compatible stand-in for a real model, built on
// CopilotKit's aimock, plus a fake Decisions endpoint for the youth protection check. It openly says it is fake — every default reply names
// itself. All behaviour lives in `fakeReply` (fake-llm/markers.mjs); this file
// only starts the server.
//
// Run directly: `node fake-llm/server.mjs`. Playwright starts it as the first
// `webServer` in fake mode and points the app's OpenRouter and SCCH providers at it
// (playwright.config.ts, docs/testing.md "Fake LLM"). The port comes from
// FAKE_LLM_PORT, which the Playwright config sets from e2e/fake-llm.constants.ts.
// It listens on loopback unless FAKE_LLM_HOST names another address; the
// container image (fake-llm/Dockerfile) sets 0.0.0.0 so compose.yaml's app
// service can reach it.
//
// Every streamed reply is cut into small chunks with a fixed delay between
// them, so a run stays in flight long enough for the UI's transient
// "generating" note to be observable.

import { LLMock } from "@copilotkit/aimock";
import { decisionsMount } from "./decisions.mjs";
import { fakeReply } from "./markers.mjs";

const port = Number(process.env.FAKE_LLM_PORT);
if (!Number.isInteger(port) || port <= 0) {
  console.error("fake-llm: set FAKE_LLM_PORT to the port to listen on.");
  process.exit(1);
}

const host = process.env.FAKE_LLM_HOST || "127.0.0.1";

const mock = new LLMock({
  host,
  port,
  latency: 40,
  chunkSize: 10,
  // The request journal is never read; keep it from growing in a long run.
  journalMaxEntries: 1,
  logLevel: "warn",
});
// aimock's `/v1/models` lists the model ids its fixtures match on, so this
// fixture makes the fake advertise one honestly named model (in the app's model
// dropdown) instead of aimock's built-in list of real-sounding names. It answers
// exactly like the catch-all below, which serves every other model id.
mock.on({ model: "novedu-fake" }, fakeReply);
mock.on({ predicate: () => true }, fakeReply);
// The youth protection check's Decisions endpoint (fake-llm/decisions.mjs).
mock.mount("/v1/decisions", decisionsMount);
// OpenRouter's key-info endpoint, which the app's OpenRouter health probe reads
// (lib/health.ts): any key is accepted, and the answer says it is fake.
mock.mount("/v1/key", {
  async handleRequest(req, res, subPath) {
    if (subPath !== "/" || req.method !== "GET") return false;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: { label: "novedu-fake", limit: null, usage: 0 } }));
    return true;
  },
});

await mock.start();
console.log(`fake-llm: listening on http://${host}:${port}/v1`);
