import { readdirSync } from "node:fs";
import { expect, it } from "vitest";
import { readModule } from "@/tests/import-graph";

// A Drizzle error's message embeds the statement's parameter values (user ids,
// a student's text, an API key). A store therefore never hands a caught error
// to the console: it reports through `reportStoreFailure` (lib/store-failure.ts),
// which logs a fixed message and the SQLSTATE only (docs/database.md, "Store
// failures").

const stores = readdirSync("lib")
  .filter((name) => name.endsWith("-store.ts"))
  .map((name) => `lib/${name}`);

it("finds the stores", () => {
  expect(stores.length).toBeGreaterThan(10);
});

it.each(stores)("%s never logs a caught error", (path) => {
  const source = readModule(path);
  const caught = new Set([...source.matchAll(/catch \((\w+)\)/g)].map((m) => m[1]));
  const leaks = [...source.matchAll(/console\.\w+\([^;]*?,\s*(\w+)\s*\)/g)]
    .filter((m) => caught.has(m[1]))
    .map((m) => m[0]);
  expect(leaks).toEqual([]);
});
