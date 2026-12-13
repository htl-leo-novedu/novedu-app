// Whether this stage may generate quiz audio, with which Azure Speech resource and as
// whom (docs/azure-runtime-env.md, "Quiz audio"). Read from the environment:
//
// - `NOVEDU_TTS_MODEL` blank: generation is OFF and the other settings are ignored.
//   Stored recordings still play.
// - the model with an endpoint and a credential kind: ON. The kind is always named, so
//   there is no silent fallback from one identity to another. A service principal has
//   its own `NOVEDU_TTS_*` settings: the generic `AZURE_*` ones belong to user sign-in.
// - the model alone: fake Speech (lib/speech/fake.ts), outside production only.
// - anything else: INVALID. Generation is refused, the log and the health page say why.
//   It never stops the boot, because quizzes and stored recordings do not need it.
//
// Problems name variables only, never their values. SERVER-ONLY.

/** The one supported model; also the suffix of every voice name (lib/speech/input.ts). */
export const SPEECH_MODEL = "MAI-Voice-2.1";

const MODEL = "NOVEDU_TTS_MODEL";
const ENDPOINT = "NOVEDU_TTS_ENDPOINT";
const CREDENTIAL = "NOVEDU_TTS_CREDENTIAL";
const TENANT_ID = "NOVEDU_TTS_TENANT_ID";
const CLIENT_ID = "NOVEDU_TTS_CLIENT_ID";
const CLIENT_SECRET = "NOVEDU_TTS_CLIENT_SECRET";

/** Entra tokens are only sent to, and only work on, a resource's own host name. */
const ENDPOINT_HOST = /^[a-z0-9-]+\.cognitiveservices\.azure\.com$/;

export type SpeechCredential =
  | { kind: "managed-identity" }
  | { kind: "azure-cli" }
  | { kind: "service-principal"; tenantId: string; clientId: string; secret: string };

export type SpeechConfig =
  | { kind: "disabled" }
  | { kind: "fake" }
  | {
      kind: "azure";
      /** Origin of the Speech resource, without a trailing slash. */
      endpoint: string;
      credential: SpeechCredential;
    }
  | { kind: "invalid"; problem: string };

export function speechConfig(env: Record<string, string | undefined> = process.env): SpeechConfig {
  const value = (name: string) => env[name]?.trim() ?? "";
  const invalid = (problem: string): SpeechConfig => ({ kind: "invalid", problem });
  const production = env.NODE_ENV === "production";

  const model = value(MODEL);
  if (!model) return { kind: "disabled" };
  if (model !== SPEECH_MODEL) return invalid(`${MODEL} must be ${SPEECH_MODEL} or empty.`);

  const endpoint = value(ENDPOINT);
  const credential = value(CREDENTIAL);
  const tenantId = value(TENANT_ID);
  const clientId = value(CLIENT_ID);
  const secret = value(CLIENT_SECRET);

  if (!endpoint && !credential && !tenantId && !clientId && !secret) {
    return production ? invalid(`${ENDPOINT} and ${CREDENTIAL} are not set.`) : { kind: "fake" };
  }
  if (!endpoint) return invalid(`${ENDPOINT} is not set.`);
  if (!credential) return invalid(`${CREDENTIAL} is not set.`);

  const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (
    url?.protocol !== "https:" ||
    !ENDPOINT_HOST.test(url.host) ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    url.username ||
    url.password
  ) {
    return invalid(`${ENDPOINT} must look like https://<resource>.cognitiveservices.azure.com.`);
  }

  if (credential === "service-principal") {
    const missing = [
      ...(tenantId ? [] : [TENANT_ID]),
      ...(clientId ? [] : [CLIENT_ID]),
      ...(secret ? [] : [CLIENT_SECRET]),
    ];
    if (missing.length > 0) return invalid(`${missing.join(", ")} not set.`);
    return {
      kind: "azure",
      endpoint: url.origin,
      credential: { kind: "service-principal", tenantId, clientId, secret },
    };
  }
  if (credential !== "managed-identity" && credential !== "azure-cli") {
    return invalid(`${CREDENTIAL} must be managed-identity, service-principal or azure-cli.`);
  }
  if (tenantId || clientId || secret) {
    return invalid(
      `${TENANT_ID}, ${CLIENT_ID} and ${CLIENT_SECRET} need ${CREDENTIAL}=service-principal.`,
    );
  }
  if (credential === "azure-cli" && production) {
    return invalid(`${CREDENTIAL}=azure-cli is for local development only.`);
  }
  return { kind: "azure", endpoint: url.origin, credential: { kind: credential } };
}

/** Whether teachers can generate audio here. All that the teacher preview learns. */
export function speechGenerationEnabled(): boolean {
  const { kind } = speechConfig();
  return kind === "fake" || kind === "azure";
}
