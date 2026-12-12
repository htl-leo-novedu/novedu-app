import { authErrorResponse, json } from "@/app/api/shared";
import { ApiAuthError, requireBearerUser } from "@/lib/api-auth";
import { readBoundedJson } from "@/lib/bounded-json";
import { checkCode } from "@/lib/code-store";
import { DEFAULT_CODING_MODEL_NAME } from "@/lib/coding-connection";
import { loadCoding } from "@/lib/coding-fetch";
import { getOrCreateCodingKey, listOwnCodingKeys } from "@/lib/coding-key-store";
import { recordError } from "@/lib/telemetry";

export const dynamic = "force-dynamic";

function unavailable() {
  return json({ message: "Coding activities temporarily unavailable." }, 503);
}

function failure(error: unknown, method: "GET" | "POST") {
  if (error instanceof ApiAuthError) return authErrorResponse(error);
  recordError(error, { "novedu.area": "api-coding-activities", method });
  return unavailable();
}

async function activity(code: string) {
  const checked = await checkCode(code);
  if (!checked.ok) {
    // The store already reported this outage. Never return a partial catalog.
    if (checked.reason === "lookup-failed") return null;
    return undefined;
  }
  if (checked.entry.module !== "coding") return undefined;

  const loaded = await loadCoding(checked.entry.fileUrl);
  const title = loaded.ok ? loaded.coding.title : undefined;
  // One default for every model: Pi compacts early on a small context window and
  // sends maxTokens as the output limit, which would cut off file writes.
  return {
    code,
    title: title ?? DEFAULT_CODING_MODEL_NAME,
    contextWindow: 128000,
    maxTokens: 16384,
  };
}

export async function GET(request: Request) {
  try {
    const { userId } = await requireBearerUser(request, "coding");
    const keys = await listOwnCodingKeys(userId);
    if (!keys) return unavailable();
    const entries = [];
    // Bound the number of concurrent YAML fetches for long-lived accounts.
    for (let i = 0; i < keys.length; i += 6) {
      const batch = await Promise.all(
        keys.slice(i, i + 6).map(async ({ code, apiKey }) => {
          const entry = await activity(code);
          return entry && { ...entry, apiKey };
        }),
      );
      if (batch.includes(null)) return unavailable();
      entries.push(...batch.filter(Boolean));
    }
    return json(entries, 200);
  } catch (error) {
    return failure(error, "GET");
  }
}

export async function POST(request: Request) {
  try {
    const { userId } = await requireBearerUser(request, "coding");
    const parsed = await readBoundedJson(request, 1024);
    if (!parsed.ok) return json({ message: parsed.message }, parsed.status);
    const body = parsed.value;
    if (typeof body.code !== "string") return json({ message: "Expected an activity code." }, 400);
    const entry = await activity(body.code);
    if (entry === null) return unavailable();
    if (!entry) return json({ message: "Coding activity unavailable." }, 404);
    const key = await getOrCreateCodingKey(entry.code, userId);
    return key ? json({ ...entry, apiKey: key.apiKey }, 200) : unavailable();
  } catch (error) {
    return failure(error, "POST");
  }
}
