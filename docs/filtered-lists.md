# Filtered lists

The teacher list screens (`/codes`, `/files`, `/images`, `/reports`, and any future
list) share one concept, so they look and behave the same and improve once. Read
this before adding a list or touching `components/list/` or a list page's
`searchParams` handling. Styling follows `docs/styling.md`; the list chrome lives
inside the list components, and pages never restate it.

These must hold; each is explained below:

- Filter, sort and page **in SQL**, from **URL search params**, never in memory (The
  one firm rule; Pagination; Sorting).
- An aggregate column is **one** query over the page, never one per row (Store
  queries).
- Delete is **bulk-only** (Bulk actions).
- Every `ORDER BY` ends in a unique primary-key tiebreaker (Pagination).

The small tables a page embeds (the per-code stats, the writing savers, the coding keys,
the usage dashboard, diagnostics) are no lists in this sense: they use `ListTable`
(`components/list-table.tsx`), which has no filters, sorting, paging or selection.

## The one firm rule: filter in the database, never in memory

Filtering is a SQL `WHERE`, never `Array.filter` or `useMemo`. The filter state lives
in the URL search params; the server page reads them and hands them to a store
function that builds a parameterized query, so the list that renders is already the
filtered result. That keeps a page correct and cheap as data grows, and makes it
shareable and back-button friendly.

## The shared list

The core sits in `components/list/`; each list adds its columns, filters and row actions
next to its page (`app/codes/_list/`, `app/files/`, `app/images/`, `app/reports/`). It is
deliberately Novedu-sized: every page composes the parts itself, and there is no generic
grid or page framework.

**Server and client.** The page and its table (`ListGrid`) are server components, so a
column's `render` may return client leaves but never crosses to the client as a function
prop. The control area, the selection and the row actions are client components. A plain
function the page calls must not live in a `"use client"` file: the server may only
render such a file's exports, and only a server boot notices. The URL halves of the
shared helpers (`lib/db/paging.ts`, `lib/db/sorting.ts`, `lib/db/owner-filter.ts`) import
no database or drizzle code, because components import them; their query halves
(`lib/db/count.ts`, `lib/db/sort-order.ts`, `lib/db/owners.ts`) are server-only.

**The filter panel is a draft.** Nothing in it loads the list until Apply (or Enter in
the search field) builds the next URL with `listHref` and navigates; closing the panel
throws the draft away, and so does a change of the applied filters under an open panel
("Clear all" in the summary line, the Back button). `listHref` drops `page` and carries
everything else.

**A default is "not set".** A filter that is on without a param (my own rows, the open
reports) reads as an empty draft value, also when an old URL spells it out, so it counts
neither for the Filters badge nor for "Clear all". The summary line still names it,
because it narrows the list.

**A multi-value filter is ONE comma-separated param** (`?module=tutor,quiz`), never a
repeated key, because `carryParams` keeps only a repeated key's first value and the
pager, sort links and filter memory all build on it. `parseMultiParam`
(`components/list/url.ts`) drops unknown values.

**Row actions are one item list shown two ways**: inline icons from `xl` up, the "…" menu
below (`components/list/row-actions.tsx`). An action that opens a dialog belongs to a
small client component per list that renders the dialog next to the actions
(`app/images/image-row-actions.tsx`, `app/reports/report-row-actions.tsx`). It mounts the
dialog on the first click and then keeps it: a page of rows must not render (or load the
images of) a page of closed dialogs, and unmounting an open one would lose the focus.

**Phones.** Below `md` there is no sideways-scrolling table: each row also renders a
folded cell in the same server pass, and CSS shows one or the other
(`components/list/list-grid.tsx`). No client-side shaping.

**Page width.** A list page passes `wide` to `PageBody`, so the page column is sized by the
table within a clamp (`components/page-main.tsx`). **Only the table may size that
column**: every other child carries `w-0 min-w-full`, and a new child without it silently
widens the list.

`searchParams` is a `Promise` in Next 16: `await` it. Reading it makes the page
dynamic, which these auth-gated pages are anyway.

### Views

A view is a use-case column set defined in code (`app/codes/_list/views.ts`) and picked by
`?view=`. Only `/codes` has more than one; a list with one column set passes no view
picker. The picker's links keep the filters but drop `sort` and `page`, since another view
has other sortable columns.

A **query column** is read by the list's SQL query and gets its `sortKey` from the store's
sort map; the view's sortable columns are the allow-list the page hands `parseSort`. A
**page column** is computed after the page is read, for the visible rows only, and only
when the active view shows it; it is never sortable and shows a dash when its computation
fails, never a wrong value. On `/codes` the page columns are Interactions and the YAML
model and reasoning (`yamlModels`, `lib/activity-llm.ts`).

### Store queries

- **Build one `SQL[]` of optional conditions and apply one `.where(and(...conditions))`.**
  Never chain `.where()`: each call replaces the previous one. `and()` over an empty
  array is a no-op and drops `undefined`. Text search uses `containsAny`
  (`lib/db/text-filter.ts`).
- **An aggregate is a separate, single query, never per row.** When a list shows a
  count from other tables (the codes list's Interactions, from the Mastra-owned
  tables joined by value), run the filtered page first, then one aggregate over its
  keys (`getInteractionCounts`, `lib/code-stats-store.ts`). No N+1.

## The owner filter

`/codes`, `/files` and `/images` answer "whose is this?" the same way: a sortable
**Owner** column and an owner filter that defaults to the signed-in teacher. The
person filter is a SQL `WHERE`, and the options are their own small query
(`lib/db/owners.ts`).

**"Owner", not "creator".** `novedu_codes.created_by` never changes, but
`novedu_files` and `novedu_images` are append-only, so their active row's
`created_by` is whoever saved the item last. The teacher guide says so, and so do
`docs/files.md` and `docs/images.md`.

**URL grammar.** `?owner=` absent or empty is the signed-in teacher, `all` is every
owner, anything else is a user id taken verbatim (`parseOwner`). The default view
therefore has no query string, and "Clear all" lands on the teacher's own items. The
bearer API routes use their own `mine` param (`docs/api.md`).

**An unknown user id is kept, not defaulted.** A stale bookmark or an owner whose last
item was deleted filters (and finds nothing), and the filter panel appends it as an
option, so the control never claims a filter the query is not applying. This is the
opposite of `parseSort`, where an unknown key falls back to the default order: here
falling back would hide what the URL asked for.

**Owner queries.** The row query LEFT-JOINs `novedu_user` by value for the display
name (`ownerJoin`). On the owner lists no condition reaches into `novedu_user` (the
search does not match owner names), so the COUNT stays join-free. The option query
gets the list's **base** conditions only, never the active search, or the owner a
teacher just picked could vanish from the filter. Both the filter and the `owner`
sort key use `ownerLabel`, so the column sorts by what it shows. `/reports` is the
exception: its Student column sorts by the bare joined name (`lib/report-store.ts`).

A page adds the feature with `parseOwner` and the filter group, summary part and column
of `components/list/owner.tsx`.

## Bulk actions

Every list selects and acts on rows the same way, through `ListSelection`
(`components/list/selection.tsx`) and the bulk bar (`components/list/bulk-bar.tsx`).

**Delete is bulk-only.** The bulk bar is the only way to delete a code, file, image or
report: no per-row trash button, no edit-page delete. The store keeps the per-item
work in one helper taking a `DbExecutor` (`closeActiveFile` in `lib/file-store.ts`,
`closeActiveImage` in `lib/image-store.ts`, `deleteCodeRows` in
`lib/code-stats-store.ts`), and the teacher-gated bulk action loops it inside one
transaction.

**A `confirm` text says what the action costs.** With one, the action asks through the
app's `ConfirmDialog` (`components/ui/confirm-dialog.tsx`); without one it runs at once
(the `/reports` "Mark resolved" and "Reopen", `docs/reports.md`). Every delete has one,
naming what is lost with the row.

**Two pools, no shared transaction.** Drizzle (`novedu_*`) and Mastra (`mastra_*`) use
separate pools. A file delete is one transaction, and an image delete closes its rows in
one transaction and removes the stored bytes afterwards (`docs/images.md`). A code
delete runs its `novedu_*` rows in one transaction but deletes each code's Mastra
threads and messages outside it (`deleteCodesAndData`).

**The selection key is what the action takes** (a file name, a code, a report id).
`ListSelection`'s `allIds` and `ListGrid`'s `rowKey` must be the same key.

**Select-all is page-scoped.** `ListSelection` narrows the selection to the rendered rows
at render time, so neither the count nor a bulk payload can carry a row from another page.

## Adding a list

Follow `app/files/` (one column set) or `app/codes/_list/` (several views).

1. Add a store function that takes the filters as SQL conditions in one `listConditions`
   (a multi-value filter as `inArray`), runs COUNT and rows from it through `paginate`, and
   exports its sort-column map. If the rows have an owner, add the owner join and a
   `list*Owners()` export.
2. Write the column catalogue (`sortKey`s from the store's sort map, a `fact` for each
   column the folded phone row shows), the folded row's title and badges, the filters and
   the row actions. A cell recipe used by two lists moves to `components/list/` or
   `components/ui/` (`docs/styling.md`).
3. Make the page `async`: gate, `await searchParams`, parse, query once, map to plain rows,
   and compose the parts, `RememberListFilter` included. Compute page columns only when
   the view shows them.
4. Add a sibling `loading.tsx` rendering `PageLoading` (`app/page-loading.tsx`). Without it
   the route shows a frozen page while the server query runs.
5. For a bulk action, add a bulk store function and a teacher-gated server action, and give
   a delete its `confirm` text.
6. Add the list to `e2e/lists.spec.ts`.

## Pagination

The skip and the limit are SQL (`LIMIT`/`OFFSET`), never an in-memory `slice()`, and
the page lives in the URL. `paginate` (`lib/db/paging.ts`) runs the COUNT and the
windowed rows and self-heals a stale `?page=`; its comments cover the parallel
queries, the over-shoot retry and why `total` may drift by a row. The bearer list
routes call the stores unpaged (`docs/api.md`).

Rules every paged store follows:

- **COUNT and rows come from one conditions array**, built once, so they cannot
  drift.
- **The `ORDER BY` must be unique.** `LIMIT`/`OFFSET` over a non-unique sort can
  repeat or skip rows between pages, so every list ends in its primary key
  (`files.id`, `images.id`, `codes.code`, `reports.id`). `sortOrder` takes it as a
  required argument.
- **The COUNT repeats the joins a filter needs**, and joins on primary keys only: a
  join that could multiply rows would inflate the count (`listReports` passes both its
  LEFT JOINs to `countRows`).
- **No filter may drop rows after the query**: a page would come up short and disagree
  with its total. `listCodes` restricts `module` with an `inArray` condition.
- **Pager hrefs derive from the effective, clamped page** (`PagedResult.page`), never
  from `?page=`.

**Known scaling limit.** The sort columns are unindexed and `OFFSET n` is O(n), which
is fine at teaching volumes. Keyset pagination is the upgrade path, and `PagedResult`
does not preclude it.

## Sorting

The `ORDER BY` is SQL too: the list is paged, so a sort must span the whole filtered
set, not the rendered rows. The sort lives in the URL as one param, `?sort=name`
ascending or `?sort=-name` descending; a header click cycles ascending, descending,
none. One sort column, never nested. A key outside the store's sort map reads as no
sort, so a bad URL degrades to the default order.

- **The store owns the allow-list.** Its exported sort-column map builds the
  `ORDER BY` and is what the page hands `parseSort`, so sortable keys are declared once.
- **An explicit sort replaces the default order**, it does not layer on top. On
  `/reports` the urgent-first order leads only while no column is sorted.
- **Sortable columns** are the ones backed by the list's own query. The selection and
  Actions columns are not, nor is any aggregate computed after the page is read (the
  codes list's Interactions).
- **Sort by what the cell displays**: the owner label, the `/reports` Status as a
  `CASE` over `resolved_at` (`lib/report-store.ts`).
- **NULLs** follow the Postgres default (last ascending, first descending); `asc()` and
  `desc()` are used plain.

A sort link and a pager link both build on `carryParams` (`lib/db/paging.ts`), so they
never disagree about the filter. A sort link drops `page`, since page 7 of a re-sorted
list is a different set. Applying a filter keeps the sort and a non-default `size`.

## Remembering the last filter

A teacher who filters `/codes`, opens a code and comes back lands on the list they
left: the browser remembers each list route's last applied query string
(`components/list-filter-memory.ts`), and links back to a list start from it. This
does not bend the firm rule. The URL stays the only filter state the app reads, and
`localStorage` only ever supplies the starting href of a link (`NavMenu`, `BackLink`).
A list page never reads the memory, so a typed, bookmarked or shared URL means what it
says.

Each list page writes its own entry (`RememberListFilter`), without the page number.
