// Client-safe constants for connecting a coding agent to a coding activity. PURE — no
// imports, no I/O — so the connection block, the API routes and the tests share one
// source of truth.
//
// Carries only non-secret values — the teacher's system prompt and the real model
// never appear here (the proxy applies them server-side).

/** Path segment an external coding agent points at: `<origin>/api/coding/v1`. */
export const CODING_API_PATH = "/api/coding/v1";

/** The generic model id a manually configured client sends; the proxy pins the real model. */
export const CODING_MODEL_ID = "coding";

/** Display name shown when the activity YAML has no `title`. */
export const DEFAULT_CODING_MODEL_NAME = "Novedu coding";

/**
 * The server the Pi extension uses without `--server` (`serverOrigin` in
 * pi-extension/client.ts; a unit test keeps the two equal).
 */
export const PI_DEFAULT_ORIGIN = "https://app.novedu.at";

export const codingBaseUrl = (origin: string): string => `${origin}${CODING_API_PATH}`;

/** The command that starts Pi against `origin`. An unknown origin (`""`) gets the default. */
export const piStartCommand = (origin: string): string =>
  origin && origin !== PI_DEFAULT_ORIGIN ? `pi --server ${origin}` : "pi";
