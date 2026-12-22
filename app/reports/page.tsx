import Link from "next/link";
import { CheckIcon, RotateCcwIcon, TrashIcon } from "@/components/icons";
import { FilterSummary } from "@/components/list/filters";
import { ListControls } from "@/components/list/list-controls";
import { ListGrid } from "@/components/list/list-grid";
import { ListPager } from "@/components/list/list-pager";
import { ListSelection } from "@/components/list/selection";
import { SortMenu } from "@/components/list/sort-menu";
import { describeSort } from "@/components/list/sorting";
import { listHref } from "@/components/list/url";
import { Notice } from "@/components/notice";
import { Main, PageBody } from "@/components/page-main";
import { RememberListFilter } from "@/components/remember-list-filter";
import { requireTeacherPage } from "@/components/require-teacher-page";
import { carryParams, type ParamRecord, parsePaging } from "@/lib/db/paging";
import { parseSort } from "@/lib/db/sorting";
import {
  deleteSelectedReportsAction,
  markSelectedReportsResolvedAction,
  reopenSelectedReportsAction,
} from "@/lib/report-actions";
import { listReports, REPORT_SORT_COLUMNS } from "@/lib/report-store";
import { getSession } from "@/lib/session";
import { REPORT_COLUMNS, reportFolded, reportLabel, reportRowAccent, toReportRow } from "./columns";
import {
  appliedReportFilters,
  clearReportFiltersHref,
  parseReportFilters,
  REPORTS_PATH,
  ReportFilterGroups,
  ReportSearch,
  reportFilterSummary,
} from "./filters";
import { ReportRowActions } from "./report-row-actions";

/** The store's order without a `?sort=`, in words. */
const DEFAULT_ORDER = "Urgent first";

// Teacher-only: the inbox of student reports across all codes, filtered, sorted and paged
// in the database from the URL (`docs/filtered-lists.md`, `docs/reports.md`). A teacher in
// student mode is denied like a student.
export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<ParamRecord>;
}) {
  const denied = await requireTeacherPage();
  if (denied) return denied;

  const session = await getSession();
  const sp = await searchParams;
  const filters = parseReportFilters(sp);
  const sort = parseSort(sp, REPORT_SORT_COLUMNS);

  const result = await listReports({
    status: filters.status,
    reaction: filters.reaction,
    search: filters.q || undefined,
    codeCreatedBy: filters.onlyMine ? (session?.user?.id ?? "") : undefined,
    paging: parsePaging(sp),
    sort,
  });

  if (result === undefined) {
    return (
      <Main>
        <Notice heading="Reports temporarily unavailable">
          <p>Reports could not be loaded right now. Try again in a moment.</p>
        </Notice>
      </Main>
    );
  }

  const rows = result.rows.map(toReportRow);
  const applied = appliedReportFilters(filters);
  const filterCount = Object.values(applied).flat().length;
  // "All codes" widens the inbox, so on its own an empty one is empty, not filtered out.
  const narrowed = filters.status !== "open" || filters.reaction !== undefined || filters.q !== "";
  const sorting = { pathname: REPORTS_PATH, params: sp, sort };

  return (
    <Main>
      <ListSelection allIds={rows.map((row) => row.id)}>
        <PageBody wide>
          <RememberListFilter
            pathname={REPORTS_PATH}
            search={carryParams(sp, ["page"]).toString()}
          />

          <ListControls
            sortMenu={
              <SortMenu columns={REPORT_COLUMNS} sorting={sorting} defaultLabel={DEFAULT_ORDER} />
            }
            filterCount={filterCount}
            filters={{ pathname: REPORTS_PATH, params: sp, applied }}
            search={<ReportSearch />}
            groups={<ReportFilterGroups />}
            summary={
              <FilterSummary
                count={`${result.total} ${result.total === 1 ? "report" : "reports"}`}
                parts={reportFilterSummary(filters)}
                clearHref={filterCount > 0 ? clearReportFiltersHref(sp) : undefined}
              />
            }
            itemNoun="report"
            bulkActions={[
              {
                label: "Mark resolved",
                pendingLabel: "Resolving",
                action: markSelectedReportsResolvedAction,
                icon: <CheckIcon />,
              },
              {
                label: "Reopen",
                pendingLabel: "Reopening",
                action: reopenSelectedReportsAction,
                icon: <RotateCcwIcon />,
              },
              {
                label: "Delete",
                pendingLabel: "Deleting",
                action: deleteSelectedReportsAction,
                icon: <TrashIcon />,
                destructive: true,
                confirm:
                  "A quiz report holds the only copy of the student's answer. This cannot be undone.",
              },
            ]}
          />

          {rows.length === 0 ? (
            <p className="w-0 min-w-full">
              {narrowed ? (
                "No reports match your filter."
              ) : (
                <>
                  No open reports. Students can flag a conversation, a graded quiz answer, or a
                  technical problem.
                  {filters.onlyMine ? (
                    <>
                      {" "}
                      <Link href={listHref(REPORTS_PATH, sp, { mine: "0" })}>Show all codes</Link>{" "}
                      to see reports on codes from other teachers.
                    </>
                  ) : null}
                </>
              )}
            </p>
          ) : (
            <ListGrid
              rows={rows}
              columns={REPORT_COLUMNS}
              rowKey={(row) => row.id}
              rowLabel={reportLabel}
              rowClassName={reportRowAccent}
              rowActions={(row) => <ReportRowActions report={row} label={reportLabel(row)} />}
              folded={reportFolded}
              sorting={sorting}
              sortLabel={describeSort(REPORT_COLUMNS, sort, DEFAULT_ORDER)}
            />
          )}

          <ListPager pathname={REPORTS_PATH} params={sp} result={result} rowCount={rows.length} />
        </PageBody>
      </ListSelection>
    </Main>
  );
}
