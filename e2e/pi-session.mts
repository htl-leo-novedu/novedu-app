// Run in a child with a fresh HOME so Pi's own credential store, package
// loader and command dispatcher participate. Only the terminal UI is scripted.
import assert from "node:assert/strict";
import {
  createAgentSessionFromServices,
  createAgentSessionServices,
  type ExtensionUIContext,
  SessionManager,
} from "@earendil-works/pi-coding-agent";

const code = process.argv[2];
const cwd = process.cwd();
const services = await createAgentSessionServices({ cwd });
const { modelRuntime } = services;
assert.ok(code);
assert.equal((await modelRuntime.getAvailable("novedu")).length, 0);
await modelRuntime.login("novedu", "oauth", {
  signal: AbortSignal.timeout(60000),
  notify(event) {
    if (event.type === "device_code") process.send?.(event.verificationUri);
  },
  async prompt() {
    throw new Error("Unexpected prompt during device approval");
  },
});
await modelRuntime.refresh({ providers: ["novedu"], allowNetwork: true });
assert.equal((await modelRuntime.getAvailable("novedu")).length, 0);

const { session } = await createAgentSessionFromServices({
  services,
  sessionManager: SessionManager.inMemory(cwd),
  noTools: "all",
});
try {
  const choices = ["Cancel", "Enable"];
  await session.bindExtensions({
    uiContext: {
      async select(title: string, options: string[]) {
        assert.match(title, /teacher can see your name/);
        const choice = choices.shift();
        assert.ok(choice && options.includes(choice));
        return choice;
      },
      notify() {},
    } as Partial<ExtensionUIContext> as ExtensionUIContext,
  });
  await session.prompt(`/novedu ${code}`);
  assert.equal((await modelRuntime.getAvailable("novedu")).length, 0);
  await session.prompt(`/novedu ${process.env.NOVEDU_SERVER}/${code}`);
  assert.equal(choices.length, 0);
  assert.equal(session.model?.provider, "novedu");
  assert.equal(session.model?.id, code);
  assert.equal(session.model?.name, "Test Coding Buddy");
} finally {
  session.dispose();
}
