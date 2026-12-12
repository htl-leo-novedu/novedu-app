import { FilterSelect, FilterToggle } from "@/components/list/filter-panel";
import { FilterGroup, type FilterSummaryPart } from "@/components/list/filters";
import type { GridColumn } from "@/components/list/list-grid";
import { ALL_OWNERS, type OwnerOption } from "@/lib/db/owner-filter";

// What the codes, files and images lists share about a row's OWNER: the filter group,
// its part of the summary line, and the column (`docs/filtered-lists.md`, "The owner
// filter"). `value` is `parseOwner`'s: `""` or my own id = mine.

/** The owner as the filter panel's draft: mine is the default, so it is "not set". */
export const appliedOwner = (value: string, currentUserId: string): string[] =>
  value === "" || value === currentUserId ? [] : [value];

/**
 * The owners besides "Mine" and "All owners", plus a URL-named owner outside that list
 * (a stale bookmark), so the control never disagrees with the filter the query applies.
 */
function otherOwners(options: OwnerOption[], value: string, currentUserId: string) {
  const others = options
    .filter((option) => option.userId !== currentUserId)
    .map((option) => ({ value: option.userId, label: option.label }));
  const [applied] = appliedOwner(value, currentUserId);
  if (applied && applied !== ALL_OWNERS && !others.some((other) => other.value === applied)) {
    others.push({ value: applied, label: applied });
  }
  return others;
}

interface OwnerFilterState {
  value: string;
  /** The list's distinct owners, from its store. */
  owners: OwnerOption[];
  currentUserId: string;
}

export function OwnerFilterGroup({ value, owners, currentUserId }: OwnerFilterState) {
  const others = otherOwners(owners, value, currentUserId);
  return (
    <FilterGroup label="Owner">
      <FilterToggle param="owner" value="">
        Mine
      </FilterToggle>
      <FilterToggle param="owner" value={ALL_OWNERS}>
        All owners
      </FilterToggle>
      {others.length > 0 ? (
        <FilterSelect
          param="owner"
          label="Other owner"
          placeholder="Other owner…"
          options={others}
        />
      ) : null}
    </FilterGroup>
  );
}

/** The owner in the summary line, always named: my own rows are a filter too. */
export function ownerSummary({
  value,
  owners,
  currentUserId,
}: OwnerFilterState): FilterSummaryPart {
  const [applied] = appliedOwner(value, currentUserId);
  if (!applied) return { label: "Owner", value: "mine" };
  if (applied === ALL_OWNERS) return { label: "Owner", value: "all owners" };
  const other = otherOwners(owners, value, currentUserId).find((o) => o.value === applied);
  return { label: "Owner", value: other?.label ?? applied };
}

/** What a row must carry for the Owner column. */
interface OwnedRow {
  /** The owner's user id (`novedu_user.id`, the row's `created_by`). */
  createdBy: string;
  /** Their name; `null` while that teacher has no user row yet. */
  ownerName: string | null;
}

/** The Owner column. Two teachers can share a name, so the tooltip carries the user id. */
export function ownerColumn<T extends OwnedRow>(): GridColumn<T, "owner"> {
  return {
    id: "owner",
    header: "Owner",
    sortKey: "owner",
    // Width-capped: the user-id fallback can be a 36-character GUID.
    className: "max-w-48 overflow-hidden text-ellipsis whitespace-nowrap",
    render: (row) => <span title={row.createdBy}>{row.ownerName ?? row.createdBy}</span>,
    fact: (row) => row.ownerName ?? row.createdBy,
  };
}
