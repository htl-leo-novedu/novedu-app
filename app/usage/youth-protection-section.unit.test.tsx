import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";

// `YouthProtectionSection` renders the three youth protection KPIs from one read,
// and its empty, off and failed-read states. The store and the screener status are
// mocked. No DB, runs in CI.

const getYouthProtectionUsage = vi.hoisted(() => vi.fn());
const youthProtectionStatus = vi.hoisted(() => vi.fn());

vi.mock("@/lib/usage-stats-store", () => ({ getYouthProtectionUsage }));
vi.mock("@/lib/youth-protection/screen", () => ({ youthProtectionStatus }));

import { YouthProtectionSection } from "./youth-protection-section";

async function render() {
  return renderToStaticMarkup(
    await YouthProtectionSection({ range: "30d", now: new Date("2026-07-04T14:30:00Z") }),
  );
}

beforeEach(() => {
  youthProtectionStatus.mockReturnValue("on");
});

it("shows checks, input tokens and the cost at $0.10 per 1M, each with its per-check figure", async () => {
  getYouthProtectionUsage.mockResolvedValue({ checks: 4_000, inputTokens: 38_000_000 });
  const html = await render();
  expect(html).toContain("Youth protection");
  expect(html).toContain("4,000");
  expect(html).toContain("38M");
  expect(html).toContain("≈ 9.5K per check");
  expect(html).toContain("$3.80");
  expect(html).toContain("≈ $0.001 per check");
  expect(html).toContain("$0.10 per 1M input tokens");
});

it("says the range is empty while the check is on", async () => {
  getYouthProtectionUsage.mockResolvedValue({ checks: 0, inputTokens: 0 });
  const html = await render();
  expect(html).toContain("No youth protection checks in this range.");
  expect(html).not.toContain("Estimated cost");
});

it("says the check is off on this server instead of an empty range", async () => {
  youthProtectionStatus.mockReturnValue("off");
  getYouthProtectionUsage.mockResolvedValue({ checks: 0, inputTokens: 0 });
  const html = await render();
  expect(html).toContain("Youth protection is off on this server");
  expect(html).not.toContain("No youth protection checks");
});

it("still shows past checks when the check is off now", async () => {
  youthProtectionStatus.mockReturnValue("off");
  getYouthProtectionUsage.mockResolvedValue({ checks: 3, inputTokens: 30_000 });
  expect(await render()).toContain("Estimated cost");
});

it("degrades to the unavailable copy when the read fails", async () => {
  getYouthProtectionUsage.mockResolvedValue(undefined);
  expect(await render()).toContain("could not be loaded");
});
