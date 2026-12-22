import { parse as parseYamlText } from "yaml";
import { listActiveFilesMentioning } from "@/lib/file-store";
import { filePublicUrl } from "@/lib/file-url";
import { resolveFragmentUrl } from "@/lib/prompt-fragments";

// Which uploaded YAML files build on which others: a tutor on a fragment library, a
// compound quiz on the quizzes it includes. Read for the files list's delete warning.
// Files hosted elsewhere (GitHub) are out of reach and never found.
// SERVER-ONLY: reads the database.

/** The YAML lists whose entries name another file by `url`. */
const REFERENCE_LISTS = ["fragment_files", "quiz_files", "text_files"];

/**
 * The absolute URLs, without query and fragment, that the YAML at `ownUrl` refers to.
 * Relative references resolve as they do when the activity loads. Lenient: whatever can't
 * be read refers to nothing.
 */
export function referencedUrls(content: string, ownUrl: string): string[] {
  let root: (Record<string, unknown> & { prompt?: Record<string, unknown> }) | null;
  try {
    root = parseYamlText(content);
  } catch {
    return [];
  }
  return REFERENCE_LISTS.flatMap((list) => {
    // A tutor keeps its lists under `prompt:`, every other kind at the top level.
    return [root?.[list], root?.prompt?.[list]].flatMap((refs) =>
      Array.isArray(refs) ? refs : [],
    );
  }).flatMap((ref) => {
    if (typeof ref?.url !== "string") return [];
    try {
      return [resolveFragmentUrl(ref.url.trim(), ownUrl).split(/[?#]/)[0] as string];
    } catch {
      return [];
    }
  });
}

export interface UsingFile {
  name: string;
  kind: string;
  owner: string;
}

/**
 * The other uploaded files that build on one of the files `names`, any teacher's.
 * `undefined` on a database error.
 */
export async function filesUsing(
  names: string[],
  origin: string,
): Promise<UsingFile[] | undefined> {
  const urls = new Set(names.map((name) => filePublicUrl(origin, name)));
  const candidates = await listActiveFilesMentioning(names);
  return candidates
    ?.filter(({ name, content }) =>
      referencedUrls(content, filePublicUrl(origin, name)).some((url) => urls.has(url)),
    )
    .map(({ name, kind, owner }) => ({ name, kind, owner }));
}
