// @vitest-environment jsdom
import { act } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, expect, test, vi } from "vitest";
import { LocalTime } from "./local-time";

vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);

// The server renders UTC. After hydration the viewer must see their own time.

afterEach(() => vi.restoreAllMocks());

test("switches from the server's UTC text to the viewer's local time", async () => {
  const seconds = Date.UTC(2026, 11, 22, 16, 51) / 1000;
  // Stands in for a viewer whose zone is not the test machine's.
  const original = Date.prototype.toLocaleString;
  vi.spyOn(Date.prototype, "toLocaleString").mockImplementation(function (
    this: Date,
    locale?: Intl.LocalesArgument,
    options?: Intl.DateTimeFormatOptions,
  ) {
    return original.call(this, locale ?? "en-US", { timeZone: "Europe/Vienna", ...options });
  });
  const container = document.createElement("div");
  document.body.append(container);
  container.innerHTML = renderToString(<LocalTime seconds={seconds} />);
  expect(container.textContent).toContain("4:51");
  await act(async () => {
    hydrateRoot(container, <LocalTime seconds={seconds} />);
  });
  expect(container.textContent).toContain("5:51");
});
