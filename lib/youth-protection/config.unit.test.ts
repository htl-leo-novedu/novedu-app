import { describe, expect, it } from "vitest";
import { youthProtectionConfig } from "@/lib/youth-protection/config";

const FULL = {
  YOUTH_PROTECTION_ENDPOINT: "https://oai.example.test/openai/v1/",
  YOUTH_PROTECTION_TENANT_ID: "tenant",
  YOUTH_PROTECTION_CLIENT_ID: "client",
  YOUTH_PROTECTION_CLIENT_SECRET: "secret-value",
};

describe("youthProtectionConfig", () => {
  it("is off with nothing set", () => {
    expect(youthProtectionConfig({})).toEqual({ kind: "off" });
  });

  it("is on with the service principal, the default deployment and no override", () => {
    expect(youthProtectionConfig(FULL)).toEqual({
      kind: "on",
      endpoint: "https://oai.example.test/openai/v1",
      deployment: "gpt-6-luna",
      modeOverride: null,
      servicePrincipal: { tenantId: "tenant", clientId: "client", secret: "secret-value" },
    });
  });

  it("takes a deployment and a mode override", () => {
    const config = youthProtectionConfig({
      ...FULL,
      YOUTH_PROTECTION_DEPLOYMENT: "luna-2",
      YOUTH_PROTECTION_MODE: "observe",
    });
    expect(config).toMatchObject({ deployment: "luna-2", modeOverride: "observe" });
  });

  it("throws on a partial configuration, naming variables but never values", () => {
    const { YOUTH_PROTECTION_CLIENT_SECRET: _, ...partial } = FULL;
    expect(() => youthProtectionConfig(partial)).toThrow(/YOUTH_PROTECTION_CLIENT_SECRET not set/);
    expect(() => youthProtectionConfig({ YOUTH_PROTECTION_CLIENT_SECRET: "secret-value" })).toThrow(
      /YOUTH_PROTECTION_ENDPOINT not set/,
    );
    try {
      youthProtectionConfig({ ...partial, YOUTH_PROTECTION_TENANT_ID: "" });
    } catch (error) {
      expect(String(error)).not.toContain("client");
      expect(String(error)).toMatch(/TENANT_ID, YOUTH_PROTECTION_CLIENT_SECRET/);
    }
  });

  it("rejects an unknown mode, and a mode without an endpoint", () => {
    expect(() => youthProtectionConfig({ ...FULL, YOUTH_PROTECTION_MODE: "off" })).toThrow(
      /must be "observe" or "block"/,
    );
    expect(() => youthProtectionConfig({ YOUTH_PROTECTION_MODE: "observe" })).toThrow(
      /YOUTH_PROTECTION_MODE is set but YOUTH_PROTECTION_ENDPOINT is not/,
    );
  });

  it("calls a loopback http endpoint without a token, and nothing else over http", () => {
    expect(
      youthProtectionConfig({ YOUTH_PROTECTION_ENDPOINT: "http://127.0.0.1:4010/v1" }),
    ).toMatchObject({ kind: "on", servicePrincipal: null, endpoint: "http://127.0.0.1:4010/v1" });
    expect(() =>
      youthProtectionConfig({ YOUTH_PROTECTION_ENDPOINT: "http://oai.example.test/v1" }),
    ).toThrow(/must use https/);
    expect(() =>
      youthProtectionConfig({ ...FULL, YOUTH_PROTECTION_ENDPOINT: "http://127.0.0.1:4010/v1" }),
    ).toThrow(/must use https/);
    expect(() => youthProtectionConfig({ YOUTH_PROTECTION_ENDPOINT: "not a url" })).toThrow(
      /is not a URL/,
    );
  });
});
