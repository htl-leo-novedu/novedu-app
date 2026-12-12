// The pure half of a list's OWNER filter (see `docs/filtered-lists.md`): the URL
// grammar and the option shape, with no drizzle and no `lib/db/index.ts` import, because
// components (`components/list/owner.tsx`) import it — the same split as `lib/db/sorting.ts` vs `lib/db/sort-order.ts` (and
// `lib/db/paging.ts` vs `lib/db/count.ts`). The query that reads the options lives
// in `lib/db/owners.ts`.
//
// "Owner" is the user-facing word on every list. On `/codes` it is literally the
// creating teacher (`created_by` never changes there); on `/files` and `/images`
// the tables are append-only, so the active row's `created_by` is whoever saved
// the item LAST. One word, defined for teachers in the guide.

import type { ParamRecord } from "@/lib/db/paging";

/** The `?owner=` value that means "every owner" — the only non-user-id one. */
export const ALL_OWNERS = "all";

/** One entry of an owner dropdown: the user id to filter by and what to show for it. */
export interface OwnerOption {
  /** The session user id (`novedu_user.id`) stored in the list table's `created_by`. */
  userId: string;
  /** `novedu_user.name`, or the raw user id when that user has no row yet. */
  label: string;
}

/**
 * Reads `?owner=` into the two things a list page needs: the control's value and
 * the store's `createdBy` filter.
 *
 * An absent or empty param means the CURRENT USER, so the default view has no query
 * string at all, and clearing the filters returns to the signed-in teacher's own items. `ALL_OWNERS` drops the filter; anything else is taken as
 * a user id VERBATIM — an unknown one simply matches nothing, and the caller renders it
 * as its own option so the control never disagrees with the URL. A repeated param is
 * first-wins, like `parseSort` and `parsePaging`.
 */
export function parseOwner(
  sp: ParamRecord,
  currentUserId: string,
): { value: string; createdBy: string | undefined } {
  const raw = (Array.isArray(sp.owner) ? sp.owner[0] : sp.owner)?.trim() ?? "";
  if (raw === "") return { value: "", createdBy: currentUserId || undefined };
  if (raw === ALL_OWNERS) return { value: ALL_OWNERS, createdBy: undefined };
  return { value: raw, createdBy: raw };
}
