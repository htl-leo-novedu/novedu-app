import { setTimeout as delay } from "node:timers/promises";
import type { OAuthCredential, ProviderAuthInteraction } from "@earendil-works/pi-ai";

export function serverOrigin(flag?: string | boolean) {
  const server = flag ?? (process.env.NOVEDU_SERVER || "https://app.novedu.at");
  const invalid = "Use an HTTPS origin or a local test server for --server or NOVEDU_SERVER.";
  if (typeof server !== "string" || !URL.canParse(server)) throw new Error(invalid);
  const url = new URL(server);
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error(invalid);
  }
  return url.origin;
}

export function activityCode(input: string, origin: string) {
  let code = input.trim();
  if (/^https?:\/\//i.test(code)) {
    if (!URL.canParse(code)) return;
    const url = new URL(code);
    if (url.origin !== origin || url.username || url.password || url.search || url.hash) return;
    code = url.pathname.slice(1).replace(/\/$/, "");
  }
  if (/^[a-z0-9-]{1,32}$/i.test(code)) return code.toLowerCase();
}

function retryAfter(headers: Headers) {
  // Better Auth uses X-Retry-After (seconds). A reverse proxy may use Retry-After.
  const value = headers.get("Retry-After") ?? headers.get("X-Retry-After");
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Date.parse(value) - Date.now() || 0;
}

export async function login(
  origin: string,
  { notify, signal }: ProviderAuthInteraction,
): Promise<OAuthCredential> {
  const client_id = "novedu-pi";
  const post = (path: string, body: object, timeout = 20000) =>
    fetch(`${origin}/api/auth/device/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id, ...body }),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
    });
  const start = await post("code", {});
  if (!start.ok) throw new Error(`Could not start Pi sign-in at ${origin}.`);
  const device = await start.json();
  const deadline = Date.now() + device.expires_in * 1000;
  let interval = device.interval * 1000;
  notify({
    type: "device_code",
    userCode: device.user_code,
    verificationUri: `${origin}/device?user_code=${encodeURIComponent(device.user_code)}`,
    copyCodeOnConfirm: false,
    expiresInSeconds: device.expires_in,
    intervalSeconds: device.interval,
  });

  let wait = interval;
  while (Date.now() < deadline) {
    await delay(Math.min(wait, deadline - Date.now()), undefined, { signal });
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    let response: Response;
    let result: { access_token?: string; expires_in?: number; error?: string };
    try {
      response = await post(
        "pi-token",
        {
          device_code: device.device_code,
          grant_type: "urn:ietf:params:oauth:grant-type:device_code",
        },
        Math.min(remaining, 20000),
      );
      if (response.status === 429 || response.status >= 500) {
        void response.body?.cancel().catch(() => {});
        if (response.status === 429) interval += 5000;
        wait = Math.max(interval, retryAfter(response.headers));
        continue;
      }
      result = await response.json();
    } catch (error) {
      signal.throwIfAborted();
      if (error instanceof SyntaxError) throw new Error("Invalid Novedu sign-in response.");
      // A connection failure or request timeout leaves the device code usable.
      wait = Math.max(interval, 5000);
      continue;
    }
    signal.throwIfAborted();
    if (Date.now() >= deadline) break;
    if (response.ok && result.access_token && result.expires_in && result.expires_in > 0) {
      return {
        type: "oauth",
        origin,
        access: result.access_token,
        refresh: "",
        expires: Date.now() + result.expires_in * 1000,
      };
    }
    if (result.error === "slow_down") interval += 5000;
    else if (result.error === "access_denied") throw new Error("Novedu sign-in denied.");
    else if (result.error !== "authorization_pending") break;
    wait = interval;
  }
  throw new Error("Novedu sign-in expired or failed. Try /login again.");
}

export interface Activity {
  code: string;
  title: string;
  apiKey: string;
  contextWindow: number;
  maxTokens: number;
}

export class SignInRequired extends Error {
  constructor() {
    super("Use /login and select Novedu to sign in.");
  }
}

export async function activities(
  origin: string,
  token: string,
  signal?: AbortSignal,
  code?: string,
): Promise<Activity[]> {
  const timeout = AbortSignal.timeout(15000);
  const response = await fetch(`${origin}/api/coding/activities`, {
    method: code ? "POST" : "GET",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: code ? JSON.stringify({ code }) : undefined,
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  if (response.status === 401) throw new SignInRequired();
  if (response.status === 404 && code) throw new Error(`Coding activity ${code} is unavailable.`);
  if (!response.ok) throw new Error("Novedu is unavailable. Try /novedu again.");
  const data = await response.json();
  const entries = code ? [data] : data;
  if (
    !Array.isArray(entries) ||
    entries.some(
      (row) =>
        !row ||
        typeof row.code !== "string" ||
        !/^[a-z0-9-]{1,32}$/.test(row.code) ||
        (code && row.code !== code) ||
        typeof row.apiKey !== "string" ||
        !/^nvk-[a-z0-9]{40}$/.test(row.apiKey) ||
        typeof row.title !== "string" ||
        !Number.isSafeInteger(row.contextWindow) ||
        row.contextWindow <= 0 ||
        !Number.isSafeInteger(row.maxTokens) ||
        row.maxTokens <= 0,
    )
  )
    throw new Error("Invalid Novedu activity list.");
  return entries;
}
