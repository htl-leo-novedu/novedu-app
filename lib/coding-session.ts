import { createHmac, randomUUID } from "node:crypto";
import { EncryptJWT, jwtDecrypt } from "jose";
import { requiredEnv } from "@/lib/required-env";

// Never insert this credential into novedu_session. Even better-auth's own
// endpoints must see an unknown token, regardless of the account's role.
const AUDIENCE = "novedu:coding";
const LIFETIME = 30 * 24 * 60 * 60;

function key() {
  return createHmac("sha256", requiredEnv("AUTH_SECRET")).update(AUDIENCE).digest();
}

export async function issueCodingSession(userId: string) {
  const token = await new EncryptJWT({})
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setAudience(AUDIENCE)
    .setSubject(userId)
    .setJti(randomUUID())
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + LIFETIME)
    .encrypt(key());
  return { access_token: token, token_type: "Bearer", expires_in: LIFETIME };
}

export async function codingSessionUser(token: string): Promise<string | undefined> {
  try {
    const { payload } = await jwtDecrypt(token, key(), {
      audience: AUDIENCE,
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
      requiredClaims: ["sub", "exp"],
    });
    return payload.sub;
  } catch {
    return undefined;
  }
}
