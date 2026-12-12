import { type FilterDraft, FilterSearch, FilterToggle } from "@/components/list/filter-panel";
import { FilterGroup, type FilterSummaryPart, searchSummary } from "@/components/list/filters";
import { appliedOwner, OwnerFilterGroup, ownerSummary } from "@/components/list/owner";
import { listHref, paramValue, parseMultiParam } from "@/components/list/url";
import { CODE_MODULES, type CodeModule, codeModuleLabels } from "@/lib/code-modules/types";
import { WINDOW_STATUSES, type WindowStatus } from "@/lib/code-window";
import { type OwnerOption, parseOwner } from "@/lib/db/owner-filter";
import type { ParamRecord } from "@/lib/db/paging";

// The `/codes` list's filters (`docs/filtered-lists.md`). Each is a URL param the store turns into
// SQL:
//
//   q       contains-search over note/code (the panel's search field)
//   owner   absent = me, `all`, or a user id
//   module  activities, comma-separated (`?module=tutor,quiz`)
//   status  window states at the request's "now", comma-separated

export const CODES_PATH = "/codes";

export interface CodeFilters {
  q: string;
  owner: { value: string; createdBy: string | undefined };
  modules: CodeModule[];
  statuses: WindowStatus[];
}

export function parseCodeFilters(sp: ParamRecord, currentUserId: string): CodeFilters {
  return {
    q: paramValue(sp, "q"),
    owner: parseOwner(sp, currentUserId),
    modules: parseMultiParam(sp, "module", CODE_MODULES),
    statuses: parseMultiParam(sp, "status", WINDOW_STATUSES),
  };
}

const STATUS_LABELS: Record<WindowStatus, string> = {
  active: "Active",
  upcoming: "Upcoming",
  expired: "Expired",
};

/** The filters the URL applies, as the panel's draft starts out. */
export function appliedCodeFilters(filters: CodeFilters, currentUserId: string): FilterDraft {
  return {
    q: filters.q ? [filters.q] : [],
    owner: appliedOwner(filters.owner.value, currentUserId),
    module: filters.modules,
    status: filters.statuses,
  };
}

/** How many filter values the list applies (the default owner is none). */
export const codeFilterCount = (filters: CodeFilters, currentUserId: string) =>
  Object.values(appliedCodeFilters(filters, currentUserId)).flat().length;

/** The panel's search field. */
export function CodeSearch() {
  return (
    <FilterGroup label="Search">
      <FilterSearch param="q" label="Search codes" placeholder="Search note or code" />
    </FilterGroup>
  );
}

/** The panel's filter groups. */
export function CodeFilterGroups({
  filters,
  owners,
  currentUserId,
}: {
  filters: CodeFilters;
  owners: OwnerOption[];
  currentUserId: string;
}) {
  return (
    <>
      <OwnerFilterGroup value={filters.owner.value} owners={owners} currentUserId={currentUserId} />
      <FilterGroup label="Activity">
        {CODE_MODULES.map((module) => (
          <FilterToggle key={module} param="module" value={module} multi>
            {codeModuleLabels[module].badge}
          </FilterToggle>
        ))}
      </FilterGroup>
      <FilterGroup label="Status">
        {WINDOW_STATUSES.map((status) => (
          <FilterToggle key={status} param="status" value={status} multi>
            {STATUS_LABELS[status]}
          </FilterToggle>
        ))}
      </FilterGroup>
    </>
  );
}

/**
 * The summary line's filters, in a fixed order: the owner always (my own codes
 * are a filter too), then activity, status and search only when set.
 */
export function codeFilterSummary(
  filters: CodeFilters,
  owners: OwnerOption[],
  currentUserId: string,
): FilterSummaryPart[] {
  const parts = [ownerSummary({ value: filters.owner.value, owners, currentUserId })];
  if (filters.modules.length > 0) {
    parts.push({
      label: "Activity",
      value: filters.modules.map((module) => codeModuleLabels[module].badge).join(", "),
    });
  }
  if (filters.statuses.length > 0) {
    parts.push({
      label: "Status",
      value: filters.statuses.map((status) => STATUS_LABELS[status]).join(", "),
    });
  }
  return [...parts, ...searchSummary(filters.q)];
}

/** The list URL with every filter cleared; the sort and page size stay. */
export const clearFiltersHref = (sp: ParamRecord) =>
  listHref(CODES_PATH, sp, {
    q: undefined,
    owner: undefined,
    module: undefined,
    status: undefined,
  });
