import type { Mode } from "@/lib/youth-protection/rules";

// Where the youth protection check sends its Decisions calls, and as whom
// (docs/youth-protection.md, "Configuration"). Read once per process from the
// environment:
//
// - nothing set: the check is OFF (CI, the demo image, most local runs). Teachers see
//   the start-page warning.
// - endpoint + tenant id + client id + client secret: ON, with an Entra token from the
//   stage's own service principal (`buildYouthProtectionCredential`,
//   lib/azure-credential.ts). Never an API key, never `DefaultAzureCredential`, never
//   the generic `AZURE_*` sign-in variables.
// - a loopback `http://` endpoint alone: ON without a token. Only a process on the
//   same machine can answer such an endpoint (the fake Decisions endpoint the e2e
//   suite runs, fake-llm/decisions.mjs); no credential is ever sent to it.
// - anything else: a partial configuration, which throws at boot (instrumentation.ts)
//   naming the variables, never their values.
//
// SERVER-ONLY.

const ENDPOINT = "YOUTH_PROTECTION_ENDPOINT";
const DEPLOYMENT = "YOUTH_PROTECTION_DEPLOYMENT";
const TENANT_ID = "YOUTH_PROTECTION_TENANT_ID";
const CLIENT_ID = "YOUTH_PROTECTION_CLIENT_ID";
const CLIENT_SECRET = "YOUTH_PROTECTION_CLIENT_SECRET";
const MODE = "YOUTH_PROTECTION_MODE";

const DEFAULT_DEPLOYMENT = "gpt-6-luna";

export interface ServicePrincipal {
  tenantId: string;
  clientId: string;
  secret: string;
}

export type YouthProtectionConfig =
  | { kind: "off" }
  | {
      kind: "on";
      /** Base URL of the OpenAI v1 API, without a trailing slash. */
      endpoint: string;
      deployment: string;
      /** `null`: a loopback endpoint, called without a token. */
      servicePrincipal: ServicePrincipal | null;
      /** The stage's override of the rules file's `mode`, if any. */
      modeOverride: Mode | null;
    };

const PROBLEM = "Youth protection is misconfigured";

function isLoopbackHttp(url: URL): boolean {
  return (
    url.protocol === "http:" &&
    (url.hostname === "127.0.0.1" || url.hostname === "localhost" || url.hostname === "[::1]")
  );
}

/** Reads the configuration; throws on a partial or invalid one. */
export function youthProtectionConfig(
  env: Record<string, string | undefined> = process.env,
): YouthProtectionConfig {
  const value = (name: string) => env[name]?.trim() ?? "";
  const endpoint = value(ENDPOINT);
  const tenantId = value(TENANT_ID);
  const clientId = value(CLIENT_ID);
  const secret = value(CLIENT_SECRET);
  const mode = value(MODE);

  if (mode !== "" && mode !== "observe" && mode !== "block") {
    throw new Error(`${PROBLEM}: ${MODE} must be "observe" or "block"`);
  }
  if (!endpoint && !tenantId && !clientId && !secret) {
    if (mode) throw new Error(`${PROBLEM}: ${MODE} is set but ${ENDPOINT} is not`);
    return { kind: "off" };
  }
  if (!endpoint) throw new Error(`${PROBLEM}: ${ENDPOINT} not set`);

  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    throw new Error(`${PROBLEM}: ${ENDPOINT} is not a URL`);
  }
  const base = {
    kind: "on" as const,
    endpoint: endpoint.replace(/\/+$/, ""),
    deployment: value(DEPLOYMENT) || DEFAULT_DEPLOYMENT,
    modeOverride: (mode || null) as Mode | null,
  };

  if (!tenantId && !clientId && !secret && isLoopbackHttp(url)) {
    return { ...base, servicePrincipal: null };
  }
  if (url.protocol !== "https:") throw new Error(`${PROBLEM}: ${ENDPOINT} must use https`);
  const missing = [
    ...(tenantId ? [] : [TENANT_ID]),
    ...(clientId ? [] : [CLIENT_ID]),
    ...(secret ? [] : [CLIENT_SECRET]),
  ];
  if (missing.length > 0) throw new Error(`${PROBLEM}: ${missing.join(", ")} not set`);
  return { ...base, servicePrincipal: { tenantId, clientId, secret } };
}
