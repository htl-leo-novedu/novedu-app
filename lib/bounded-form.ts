// Reading a `multipart/form-data` request body under a HARD byte cap — the
// multipart sibling of `readBoundedJson` (lib/bounded-json.ts), used by the
// bearer image upload. A `Content-Length` check at the call site is only a fast
// reject for honest clients; THIS is the real bound: a chunked body that omits
// or understates Content-Length is streamed here and abandoned the moment it
// crosses the cap, so it can never be buffered unbounded into memory.
//
// Parsing itself is the platform's own multipart reader
// (`new Response(buffer, …).formData()`) over the BOUNDED buffer — no multipart
// dependency, and `request.formData()` (which is unbounded) is never called.
// Never throws: a malformed body is a 400, an oversized one a 413.
//
// `readBoundedUrlEncoded` is the same bound for the small
// `application/x-www-form-urlencoded` bodies of the public Moodle routes
// (docs/moodle.md). No route handler calls `request.formData()`; the guard is in
// tests/unit/api-surface.unit.test.ts.

export type BoundedFormResult =
  | { ok: true; form: FormData }
  | { ok: false; status: 400 | 413; message: string };

export async function readBoundedFormData(
  req: Request,
  maxBytes: number,
): Promise<BoundedFormResult> {
  const notMultipart = {
    ok: false as const,
    status: 400 as const,
    message: "The request body must be multipart/form-data.",
  };
  const malformed = {
    ok: false as const,
    status: 400 as const,
    message: "The request body is not valid multipart/form-data.",
  };
  const tooLarge = {
    ok: false as const,
    status: 413 as const,
    message: "Request body is too large.",
  };

  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().startsWith("multipart/form-data")) return notMultipart;
  if (!req.body) return malformed;

  const buffer = await readBytes(req.body, maxBytes);
  if (buffer === "too-large") return tooLarge;
  if (buffer === "failed") return malformed;

  try {
    // A missing or truncated boundary makes this throw a TypeError — a 400,
    // never a 500.
    const form = await new Response(buffer, {
      headers: { "content-type": contentType },
    }).formData();
    return { ok: true, form };
  } catch {
    return malformed;
  }
}

export type BoundedUrlEncodedResult =
  | { ok: true; params: URLSearchParams }
  | { ok: false; status: 400 | 413; message: string };

/**
 * A form-encoded body under the same hard cap. The content type is not checked:
 * `URLSearchParams` parses any text without throwing, and a body in another
 * format just yields fields the caller's own checks refuse.
 */
export async function readBoundedUrlEncoded(
  req: Request,
  maxBytes: number,
): Promise<BoundedUrlEncodedResult> {
  if (!req.body) return { ok: true, params: new URLSearchParams() };
  const buffer = await readBytes(req.body, maxBytes);
  if (buffer === "too-large") {
    return { ok: false, status: 413, message: "Request body is too large." };
  }
  if (buffer === "failed") {
    return { ok: false, status: 400, message: "The request body could not be read." };
  }
  return { ok: true, params: new URLSearchParams(new TextDecoder().decode(buffer)) };
}

/** Streams `body` into one buffer, abandoning it the moment it crosses `maxBytes`. */
async function readBytes(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Uint8Array<ArrayBuffer> | "too-large" | "failed"> {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return "too-large";
      }
      chunks.push(value);
    }
  } catch {
    return "failed";
  }

  const buffer = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    buffer.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return buffer;
}
