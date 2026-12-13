import { describe, expect, it } from "vitest";
import { speechConfig } from "@/lib/speech/config";

const ENDPOINT = "https://speech-novedu-dev.cognitiveservices.azure.com";
const SERVICE_PRINCIPAL = {
  NOVEDU_TTS_TENANT_ID: "tenant",
  NOVEDU_TTS_CLIENT_ID: "client",
  NOVEDU_TTS_CLIENT_SECRET: "secret-value",
};

const config = (env: Record<string, string>) =>
  speechConfig({ NOVEDU_TTS_MODEL: "MAI-Voice-2.1", NODE_ENV: "production", ...env });

describe("speechConfig", () => {
  it.each([undefined, "", "  \n"])("is disabled without a model (%j)", (model) => {
    expect(
      speechConfig({
        NOVEDU_TTS_MODEL: model,
        NOVEDU_TTS_ENDPOINT: "nonsense",
        NODE_ENV: "production",
      }),
    ).toEqual({ kind: "disabled" });
  });

  it.each([
    ["managed-identity", {}, { kind: "managed-identity" }],
    [
      "service-principal",
      SERVICE_PRINCIPAL,
      {
        kind: "service-principal",
        tenantId: "tenant",
        clientId: "client",
        secret: "secret-value",
      },
    ],
  ])("uses the %s", (kind, extra, credential) => {
    expect(
      config({ NOVEDU_TTS_ENDPOINT: `${ENDPOINT}/`, NOVEDU_TTS_CREDENTIAL: kind, ...extra }),
    ).toEqual({ kind: "azure", endpoint: ENDPOINT, credential });
  });

  it("uses the az login for explicit live tests, never in production", () => {
    const env = { NOVEDU_TTS_ENDPOINT: ENDPOINT, NOVEDU_TTS_CREDENTIAL: "azure-cli" };
    expect(config({ ...env, NODE_ENV: "development" })).toMatchObject({
      kind: "azure",
      credential: { kind: "azure-cli" },
    });
    expect(config(env).kind).toBe("invalid");
  });

  it("defaults to fake Speech outside production only", () => {
    expect(config({ NODE_ENV: "development" })).toEqual({ kind: "fake" });
    expect(config({})).toMatchObject({ kind: "invalid" });
  });

  it.each([
    ["another model", { NOVEDU_TTS_MODEL: "MAI-Voice-2.1-Flash" }, "NOVEDU_TTS_MODEL"],
    ["no endpoint", { NOVEDU_TTS_CREDENTIAL: "managed-identity" }, "NOVEDU_TTS_ENDPOINT"],
    ["no credential kind", { NOVEDU_TTS_ENDPOINT: ENDPOINT }, "NOVEDU_TTS_CREDENTIAL"],
    [
      "an unknown credential kind",
      { NOVEDU_TTS_ENDPOINT: ENDPOINT, NOVEDU_TTS_CREDENTIAL: "api-key" },
      "NOVEDU_TTS_CREDENTIAL",
    ],
    [
      "a service principal without its secret",
      {
        NOVEDU_TTS_ENDPOINT: ENDPOINT,
        NOVEDU_TTS_CREDENTIAL: "service-principal",
        ...SERVICE_PRINCIPAL,
        NOVEDU_TTS_CLIENT_SECRET: "",
      },
      "NOVEDU_TTS_CLIENT_SECRET",
    ],
    [
      "a managed identity next to a service principal",
      {
        NOVEDU_TTS_ENDPOINT: ENDPOINT,
        NOVEDU_TTS_CREDENTIAL: "managed-identity",
        ...SERVICE_PRINCIPAL,
      },
      "NOVEDU_TTS_CREDENTIAL",
    ],
  ])("refuses %s and names the variable", (_case, env, variable) => {
    const result = config(env);
    expect(result).toMatchObject({ kind: "invalid", problem: expect.stringContaining(variable) });
    expect(JSON.stringify(result)).not.toContain("secret-value");
  });

  // The token goes to this host, and only the resource's own host accepts it.
  it.each([
    "http://speech-novedu-dev.cognitiveservices.azure.com",
    "https://westeurope.api.cognitive.microsoft.com",
    "https://speech.cognitiveservices.azure.com.example.com",
    "https://user@speech.cognitiveservices.azure.com",
    "https://speech.cognitiveservices.azure.com/tts",
    "speech.cognitiveservices.azure.com",
  ])("refuses the endpoint %s", (endpoint) => {
    expect(
      config({ NOVEDU_TTS_ENDPOINT: endpoint, NOVEDU_TTS_CREDENTIAL: "managed-identity" }),
    ).toMatchObject({ kind: "invalid", problem: expect.stringContaining("NOVEDU_TTS_ENDPOINT") });
  });
});
