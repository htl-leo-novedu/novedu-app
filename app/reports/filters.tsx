import { type FilterDraft, FilterSearch, FilterToggle } from "@/components/list/filter-panel";
import { FilterGroup, type FilterSummaryPart, searchSummary } from "@/components/list/filters";
import { listHref, paramValue } from "@/components/list/url";
import type { ParamRecord } from "@/lib/db/paging";
import type { ReportStatusFilter } from "@/lib/report-store";
import {
  isReportReaction,
  REPORT_REACTION_LABELS,
  REPORT_REACTIONS,
  type ReportReaction,
} from "@/lib/report-types";

// The `/reports` inbox's filters (`docs/filtered-lists.md`). Two of them are ON without a
// param: the inbox opens on the open reports of my own codes.
//
//   status    absent = open, `resolved`, `all`
//   reaction  absent = any, or one reaction
//   mine      absent = my codes, `0` = all codes
//   q         contains-search over description, student and code

export const REPORTS_PATH = "/reports";

export interface ReportFilters {
  status: ReportStatusFilter;
  reaction: ReportReaction | undefined;
  onlyMine: boolean;
  q: string;
}

export function parseReportFilters(sp: ParamRecord): ReportFilters {
  const status = paramValue(sp, "status");
  const reaction = paramValue(sp, "reaction");
  return {
    status: status === "resolved" || status === "all" ? status : "open",
    reaction: isReportReaction(reaction) ? reaction : undefined,
    onlyMine: paramValue(sp, "mine") !== "0",
    q: paramValue(sp, "q"),
  };
}

/** The filters the URL applies, as the panel's draft starts out; a default is "not set". */
export const appliedReportFilters = (filters: ReportFilters): FilterDraft => ({
  q: filters.q ? [filters.q] : [],
  status: filters.status === "open" ? [] : [filters.status],
  reaction: filters.reaction ? [filters.reaction] : [],
  mine: filters.onlyMine ? [] : ["0"],
});

export function ReportSearch() {
  return (
    <FilterGroup label="Search">
      <FilterSearch
        param="q"
        label="Search reports"
        placeholder="Search description, student or code"
      />
    </FilterGroup>
  );
}

export function ReportFilterGroups() {
  return (
    <>
      <FilterGroup label="Codes">
        <FilterToggle param="mine" value="">
          My codes
        </FilterToggle>
        <FilterToggle param="mine" value="0">
          All codes
        </FilterToggle>
      </FilterGroup>
      <FilterGroup label="Status">
        <FilterToggle param="status" value="">
          Open
        </FilterToggle>
        <FilterToggle param="status" value="resolved">
          Resolved
        </FilterToggle>
        <FilterToggle param="status" value="all">
          All
        </FilterToggle>
      </FilterGroup>
      <FilterGroup label="Reaction">
        <FilterToggle param="reaction" value="">
          Any
        </FilterToggle>
        {REPORT_REACTIONS.map((reaction) => (
          <FilterToggle key={reaction} param="reaction" value={reaction}>
            {REPORT_REACTION_LABELS[reaction]}
          </FilterToggle>
        ))}
      </FilterGroup>
    </>
  );
}

/** The summary line's filters. The two that are on by default are always named. */
export const reportFilterSummary = (filters: ReportFilters): FilterSummaryPart[] => [
  { label: "Codes", value: filters.onlyMine ? "mine" : "all" },
  { label: "Status", value: filters.status },
  ...(filters.reaction
    ? [{ label: "Reaction", value: REPORT_REACTION_LABELS[filters.reaction] }]
    : []),
  ...searchSummary(filters.q),
];

/** The inbox URL with every filter back at its default; the sort and page size stay. */
export const clearReportFiltersHref = (sp: ParamRecord) =>
  listHref(REPORTS_PATH, sp, {
    q: undefined,
    status: undefined,
    reaction: undefined,
    mine: undefined,
  });
