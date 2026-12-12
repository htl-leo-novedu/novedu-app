import { and, eq } from "drizzle-orm";
import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import { getDb } from "@/lib/db";
import { authAccounts } from "@/lib/db/auth-schema";
import { requiredEnv } from "@/lib/required-env";

// The TypeScript playground's way into /api/coding/activities (docs/api.md, "School
// login"): its server sends an Entra access token it obtained for the logged-in
// student. Only `requireBearerUser(request, "coding")` may call this module.
//
// An outage (Entra's keys, the database) THROWS and becomes the route's 503; only a
// verdict on the token itself is `undefined`. Never log the token or its claims.
//
// SERVER-ONLY: uses the database. Never import from client components.

/** The playground's app registration, the one client these tokens may come from. */
const PLAYGROUND_CLIENT_ID = "35291812-866e-4a08-8f6f-bba2d8bf8f57";
const SCOPE = "coding.access";

/** The tenant's signing keys, cached by jose; created on first use, not at import. */
let tenantKeys: JWTVerifyGetKey | undefined;

/** The Entra `oid` of a valid playground token, `undefined` for any other token. */
export async function verifyPlaygroundToken(token: string): Promise<string | undefined> {
  if (process.env.NOVEDU_AUTH_MODE === "demo") return undefined;

  // Always the school's own tenant: an app registration can admit foreign accounts.
  const authority = `https://login.microsoftonline.com/${requiredEnv("AZURE_TENANT_ID")}`;
  tenantKeys ??= createRemoteJWKSet(new URL(`${authority}/discovery/v2.0/keys`));
  const keys = tenantKeys;

  let outage: unknown;
  try {
    const { payload } = await jwtVerify(
      token,
      async (header, jws) => {
        try {
          return await keys(header, jws);
        } catch (error) {
          const tokenNamesNoKey =
            error instanceof errors.JWKSNoMatchingKey ||
            error instanceof errors.JWKSMultipleMatchingKeys;
          if (!tokenNamesNoKey) outage = error;
          throw error;
        }
      },
      {
        algorithms: ["RS256"],
        issuer: `${authority}/v2.0`,
        audience: requiredEnv("AZURE_CLIENT_ID"),
        requiredClaims: ["exp"],
      },
    );
    const { azp, scp, oid } = payload;
    if (azp !== PLAYGROUND_CLIENT_ID) return undefined;
    if (typeof scp !== "string" || !scp.split(" ").includes(SCOPE)) return undefined;
    return typeof oid === "string" && oid ? oid : undefined;
  } catch {
    if (outage) throw outage;
    return undefined;
  }
}

/**
 * The Novedu user who signed in with this Entra identity, `undefined` without one.
 * The `oid` is the only match: never the name or e-mail, and never a new user.
 */
export async function userIdForOid(oid: string): Promise<string | undefined> {
  const [account] = await getDb()
    .select({ userId: authAccounts.userId })
    .from(authAccounts)
    .where(and(eq(authAccounts.providerId, "microsoft"), eq(authAccounts.accountId, oid)))
    .limit(1);
  return account?.userId;
}
