import { afterEach, describe, expect, it, vi } from "vitest";
import { PI_DEFAULT_ORIGIN, piStartCommand } from "@/lib/coding-connection";
import { serverOrigin } from "@/pi-extension/client";

afterEach(() => vi.unstubAllEnvs());

describe("piStartCommand", () => {
  it("leaves --server out exactly for the extension's own default server", () => {
    vi.stubEnv("NOVEDU_SERVER", "");
    expect(serverOrigin()).toBe(PI_DEFAULT_ORIGIN);
    expect(piStartCommand(PI_DEFAULT_ORIGIN)).toBe("pi");
  });

  it("names any other server, in a form the extension accepts", () => {
    for (const origin of ["https://dev.novedu.at", "http://localhost:3000"]) {
      expect(piStartCommand(origin)).toBe(`pi --server ${origin}`);
      expect(serverOrigin(origin)).toBe(origin);
    }
  });

  it("falls back to plain pi when the origin is unknown", () => {
    expect(piStartCommand("")).toBe("pi");
  });
});
