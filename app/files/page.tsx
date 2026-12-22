import Link from "next/link";
import { TrashIcon } from "@/components/icons";
import { FilterSearch } from "@/components/list/filter-panel";
import { FilterGroup, FilterSummary, searchSummary } from "@/components/list/filters";
import { ListControls } from "@/components/list/list-controls";
import { ListGrid } from "@/components/list/list-grid";
import { ListPager } from "@/components/list/list-pager";
import { appliedOwner, OwnerFilterGroup, ownerSummary } from "@/components/list/owner";
import { ListSelection } from "@/components/list/selection";
import { SortMenu } from "@/components/list/sort-menu";
import { describeSort } from "@/components/list/sorting";
import { listHref, paramValue } from "@/components/list/url";
import { Notice } from "@/components/notice";
import { Main, PageBody } from "@/components/page-main";
import { RememberListFilter } from "@/components/remember-list-filter";
import { requireTeacherPage } from "@/components/require-teacher-page";
import { buttonVariants } from "@/components/ui/button";
import { resolveAppOriginOr } from "@/lib/app-origin";
import { parseOwner } from "@/lib/db/owner-filter";
import { carryParams, type ParamRecord, parsePaging } from "@/lib/db/paging";
import { parseSort } from "@/lib/db/sorting";
import { FILE_SORT_COLUMNS, listFileOwners, listFiles } from "@/lib/file-store";
import { filePublicUrl } from "@/lib/file-url";
import { deleteSelectedFilesAction, filesDeleteImpactAction } from "@/lib/files-actions";
import { getSession } from "@/lib/session";
import { FILE_COLUMNS, FileRowActions, fileFolded, toFileRow } from "./columns";

const PATH = "/files";
/** The store's order without a `?sort=`, in words. */
const DEFAULT_ORDER = "Newest first";

// Teacher-only: every app-hosted YAML file, filtered, sorted and paged in the database
// from the URL (`docs/filtered-lists.md`). No row-level security: every teacher sees and
// maintains every file. A teacher in student mode is denied like a student.
export default async function FilesPage({ searchParams }: { searchParams: Promise<ParamRecord> }) {
  const denied = await requireTeacherPage();
  if (denied) return denied;

  const session = await getSession();
  const currentUserId = session?.user?.id ?? "";

  const sp = await searchParams;
  const q = paramValue(sp, "q");
  const owner = parseOwner(sp, currentUserId);
  const sort = parseSort(sp, FILE_SORT_COLUMNS);

  // The owner choices come from the whole (unfiltered) set, so an owner a teacher just
  // picked can't disappear from the control that picked them.
  const [result, owners] = await Promise.all([
    listFiles({
      search: q || undefined,
      createdBy: owner.createdBy,
      paging: parsePaging(sp),
      sort,
    }),
    listFileOwners(),
  ]);

  if (result === undefined) {
    return (
      <Main>
        <Notice heading="Files temporarily unavailable">
          <p>Your files could not be loaded right now. Try again in a moment.</p>
        </Notice>
      </Main>
    );
  }

  // Resolved once on the server, so every row builds its URL the same way.
  const origin = await resolveAppOriginOr("");

  const rows = result.rows.map(toFileRow);
  const ownerFilter = { value: owner.value, owners, currentUserId };
  const applied = { q: q ? [q] : [], owner: appliedOwner(owner.value, currentUserId) };
  const filterCount = Object.values(applied).flat().length;
  const sorting = { pathname: PATH, params: sp, sort };

  return (
    <Main>
      <ListSelection allIds={rows.map((row) => row.name)}>
        <PageBody wide>
          <RememberListFilter pathname={PATH} search={carryParams(sp, ["page"]).toString()} />

          <ListControls
            sortMenu={
              <SortMenu columns={FILE_COLUMNS} sorting={sorting} defaultLabel={DEFAULT_ORDER} />
            }
            actions={
              <>
                <Link href="/files/new" className={buttonVariants()}>
                  New file
                </Link>
                <Link href="/files/preview" className={buttonVariants()}>
                  Preview Quiz Questions
                </Link>
                <Link href="/images" className={buttonVariants()}>
                  Manage images
                </Link>
              </>
            }
            filterCount={filterCount}
            filters={{ pathname: PATH, params: sp, applied }}
            search={
              <FilterGroup label="Search">
                <FilterSearch
                  param="q"
                  label="Search files"
                  placeholder="Search name, title or description"
                />
              </FilterGroup>
            }
            groups={<OwnerFilterGroup {...ownerFilter} />}
            summary={
              <FilterSummary
                count={`${result.total} ${result.total === 1 ? "file" : "files"}`}
                parts={[ownerSummary(ownerFilter), ...searchSummary(q)]}
                clearHref={
                  filterCount > 0
                    ? listHref(PATH, sp, { q: undefined, owner: undefined })
                    : undefined
                }
              />
            }
            itemNoun="file"
            bulkActions={[
              {
                label: "Delete",
                pendingLabel: "Deleting",
                action: deleteSelectedFilesAction,
                icon: <TrashIcon />,
                destructive: true,
                impact: filesDeleteImpactAction,
                confirm:
                  "Files outside Novedu, for example on GitHub, are not checked. If they use a deleted file, they stop working. This cannot be undone.",
              },
            ]}
          />

          {rows.length === 0 ? (
            <p className="w-0 min-w-full">
              {filterCount > 0 ? (
                "No files match your filter."
              ) : (
                <>
                  No files yet. <Link href="/files/new">Create one</Link> to host a tutor, fragment
                  or quiz YAML.
                </>
              )}
            </p>
          ) : (
            <ListGrid
              rows={rows}
              columns={FILE_COLUMNS}
              rowKey={(row) => row.name}
              rowLabel={(row) => row.name}
              rowActions={(row) => (
                <FileRowActions row={row} url={filePublicUrl(origin, row.name)} />
              )}
              folded={fileFolded}
              sorting={sorting}
              sortLabel={describeSort(FILE_COLUMNS, sort, DEFAULT_ORDER)}
            />
          )}

          <ListPager pathname={PATH} params={sp} result={result} rowCount={rows.length} />
        </PageBody>
      </ListSelection>
    </Main>
  );
}
