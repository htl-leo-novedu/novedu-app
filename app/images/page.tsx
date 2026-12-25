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
import { parseOwner } from "@/lib/db/owner-filter";
import { carryParams, type ParamRecord, parsePaging } from "@/lib/db/paging";
import { parseSort } from "@/lib/db/sorting";
import { MODEL_MIME } from "@/lib/file-name";
import { IMAGE_SORT_COLUMNS, listImageOwners, listImages } from "@/lib/image-store";
import { deleteSelectedImagesAction } from "@/lib/images-actions";
import { getSession } from "@/lib/session";
import { IMAGE_COLUMNS, imageFolded, toImageRow } from "./columns";
import { ImageRowActions } from "./image-row-actions";

const PATH = "/images";
/** The store's order without a `?sort=`, in words. */
const DEFAULT_ORDER = "Newest first";

// Teacher-only: every app-hosted image, filtered, sorted and paged in the database from
// the URL (`docs/filtered-lists.md`). No row-level security: every teacher sees and
// maintains every image. A teacher in student mode is denied like a student.
export default async function ImagesPage({ searchParams }: { searchParams: Promise<ParamRecord> }) {
  const denied = await requireTeacherPage();
  if (denied) return denied;

  const session = await getSession();
  const currentUserId = session?.user?.id ?? "";

  const sp = await searchParams;
  const q = paramValue(sp, "q");
  const owner = parseOwner(sp, currentUserId);
  const sort = parseSort(sp, IMAGE_SORT_COLUMNS);

  // The owner choices come from the whole (unfiltered) set, so an owner a teacher just
  // picked can't disappear from the control that picked them.
  const [result, owners] = await Promise.all([
    listImages({
      search: q || undefined,
      createdBy: owner.createdBy,
      paging: parsePaging(sp),
      sort,
    }),
    listImageOwners(),
  ]);

  if (result === undefined) {
    return (
      <Main>
        <Notice heading="Images temporarily unavailable">
          <p>Your images could not be loaded right now. Try again in a moment.</p>
        </Notice>
      </Main>
    );
  }

  const rows = result.rows.map(toImageRow);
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
              <SortMenu columns={IMAGE_COLUMNS} sorting={sorting} defaultLabel={DEFAULT_ORDER} />
            }
            actions={
              <Link href="/images/new" className={buttonVariants()}>
                New image
              </Link>
            }
            filterCount={filterCount}
            filters={{ pathname: PATH, params: sp, applied }}
            search={
              <FilterGroup label="Search">
                <FilterSearch param="q" label="Search images" placeholder="Search name" />
              </FilterGroup>
            }
            groups={<OwnerFilterGroup {...ownerFilter} />}
            summary={
              <FilterSummary
                count={`${result.total} ${result.total === 1 ? "image" : "images"}`}
                parts={[ownerSummary(ownerFilter), ...searchSummary(q)]}
                clearHref={
                  filterCount > 0
                    ? listHref(PATH, sp, { q: undefined, owner: undefined })
                    : undefined
                }
              />
            }
            itemNoun="image"
            bulkActions={[
              {
                label: "Delete",
                pendingLabel: "Deleting",
                action: deleteSelectedImagesAction,
                icon: <TrashIcon />,
                destructive: true,
                confirm:
                  "Activities that use a deleted image show no image. This cannot be undone.",
              },
            ]}
          />

          {rows.length === 0 ? (
            <p className="w-0 min-w-full">
              {filterCount > 0 ? (
                "No images match your filter."
              ) : (
                <>
                  No images yet. <Link href="/images/new">Upload one</Link> to reference it from
                  your YAML content.
                </>
              )}
            </p>
          ) : (
            <ListGrid
              rows={rows}
              columns={IMAGE_COLUMNS}
              rowKey={(row) => row.name}
              rowLabel={(row) => row.name}
              rowActions={(row) => (
                <ImageRowActions
                  name={row.name}
                  // A browser cannot show a 3D model as an image.
                  url={row.mimeType === MODEL_MIME ? null : row.viewUrl}
                  credit={row.credit}
                />
              )}
              folded={imageFolded}
              sorting={sorting}
              sortLabel={describeSort(IMAGE_COLUMNS, sort, DEFAULT_ORDER)}
            />
          )}

          <ListPager pathname={PATH} params={sp} result={result} rowCount={rows.length} />
        </PageBody>
      </ListSelection>
    </Main>
  );
}
