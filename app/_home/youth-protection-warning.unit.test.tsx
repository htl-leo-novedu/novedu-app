import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { youthProtection } from "@/lib/youth-protection/screen";
import { YouthProtectionWarning } from "./youth-protection-warning";

vi.mock("@/lib/youth-protection/screen", () => ({ youthProtection: vi.fn() }));

// The teachers' start-page warning (docs/youth-protection.md, "What teachers see").

function withStatus(status: "on" | "off" | "broken") {
  vi.mocked(youthProtection).mockReturnValue({ status: () => status } as never);
}

beforeEach(() => vi.mocked(youthProtection).mockReset());

describe("YouthProtectionWarning", () => {
  it("is absent while the check works", () => {
    withStatus("on");
    expect(renderToStaticMarkup(<YouthProtectionWarning />)).toBe("");
  });

  it.each(["off", "broken"] as const)("warns in English and German when the check is %s", (s) => {
    withStatus(s);
    const html = renderToStaticMarkup(<YouthProtectionWarning />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Novedu runs without youth protection.");
    expect(html).toContain("Novedu läuft ohne Jugendschutz.");
  });
});
