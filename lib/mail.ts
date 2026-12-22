import type { AccessToken, TokenCredential } from "@azure/identity";
import { buildMailCredential } from "@/lib/azure-credential";

// The ONE place that talks to the mail service, Azure Communication Services Email
// (docs/azure-runtime-env.md, "Mail"). Microsoft retires that service, so everything
// specific to it stays in this file. Read from the environment:
//
// - neither variable set: mail is OFF (local development, CI, the demo image).
// - both set: ON. `NOVEDU_MAIL_SENDER` must be a sender address of the service.
// - anything else: INVALID. Nothing is sent and the startup log names the variable. It
//   never stops the boot, because nothing may depend on a mail (docs/reports.md).
//
// The send API is one REST call, so there is no SDK. SERVER-ONLY.

const ENDPOINT = "NOVEDU_MAIL_ENDPOINT";
const SENDER = "NOVEDU_MAIL_SENDER";

/** The Entra token is only ever sent to a Communication Services host. */
const ENDPOINT_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)*\.communication\.azure\.com$/;
const TOKEN_SCOPE = "https://communication.azure.com/.default";
const API_VERSION = "2023-03-31";
const TIMEOUT_MS = 15_000;

export type MailConfig =
  | { kind: "off" }
  | { kind: "on"; endpoint: string; sender: string }
  | { kind: "invalid"; problem: string };

export function mailConfig(env: Record<string, string | undefined> = process.env): MailConfig {
  const endpoint = env[ENDPOINT]?.trim() ?? "";
  const sender = env[SENDER]?.trim() ?? "";
  if (!endpoint && !sender) return { kind: "off" };
  if (!endpoint) return { kind: "invalid", problem: `${ENDPOINT} is not set.` };
  if (!sender) return { kind: "invalid", problem: `${SENDER} is not set.` };

  const url = URL.canParse(endpoint) ? new URL(endpoint) : null;
  if (url?.protocol !== "https:" || !ENDPOINT_HOST.test(url.host)) {
    return {
      kind: "invalid",
      problem: `${ENDPOINT} must look like https://<resource>.<region>.communication.azure.com.`,
    };
  }
  return { kind: "on", endpoint: url.origin, sender };
}

let credential: TokenCredential | undefined;

/**
 * Hands one plain-text mail to the service. Resolves once the service has accepted it,
 * which is not yet a delivery. Throws when mail is not configured or the service
 * refuses. The error names the HTTP status only: a response body can repeat the address.
 */
export async function sendMail(mail: { to: string; subject: string; text: string }): Promise<void> {
  const config = mailConfig();
  if (config.kind !== "on") throw new Error("Mail is not configured");

  credential ??= buildMailCredential();
  const token: AccessToken | null = await credential.getToken(TOKEN_SCOPE);
  if (!token) throw new Error("Mail: no Entra token");

  const response = await fetch(`${config.endpoint}/emails:send?api-version=${API_VERSION}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token.token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      senderAddress: config.sender,
      recipients: { to: [{ address: mail.to }] },
      content: { subject: mail.subject, plainText: mail.text },
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    cache: "no-store",
  });
  if (!response.ok) throw new Error(`Mail: the service answered HTTP ${response.status}`);
}
