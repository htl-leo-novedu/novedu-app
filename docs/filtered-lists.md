# Filtered lists

The teacher list screens (`/codes`, `/files`, `/images`, `/reports`, and any future
list) share one concept, so they look and behave the same and improve once. Read
this before adding a list or touching `components/data-list.tsx`,
`components/list-filter-bar.tsx`, `components/list/`, or a list page's
`searchParams` handling. Styling follows `docs/styling.md`; the list chrome lives
inside the list components, and pages never restate it.

These must hold; each is explained below:

- Filter, sort and page **in SQL**, from **URL search params**, never in memory (The
  one firm rule; Pagination; Sorting).
- An aggregate column is **one** query over the page, never one per row (Store
  queries).
- Delete is **bulk-only** (Multi-delete).
- Every `ORDER BY` ends in a unique primary-key tiebreaker (Pagination).

Two list engines render these screens. The **classic engine** (`DataList` +
`ListFilterBar`, most of this doc) renders every list. `/codes` also has the **new
engine** (`components/list/`, "The new list engine" below), picked per device by a
Classic/New switch, classic by default. The firm rule, paging, sorting and the filter
memory hold for both.

## The one firm rule: filter in the database, never in memory

Filtering is a SQL `WHERE`, never `Array.filter` or `useMemo`. The filter state lives
in the URL search params; the server page reads them and hands them to a store
function that builds a parameterized query, so the list that renders is already the
filtered result. That keeps a page correct and cheap as data grows, and makes it
shareable and back-button friendly.

## The classic engine

`DataList` and `ListTable` (`components/data-list.tsx`) are **server** components;
`ListFilterBar` (`components/list-filter-bar.tsx`) is the only client control. The
URL halves of the shared helpers (`lib/db/paging.ts`, `lib/db/sorting.ts`,
`lib/db/owner-filter.ts`) import no database or drizzle code, because components and
the client filter bar import them; their query halves (`lib/db/count.ts`,
`lib/db/sort-order.ts`, `lib/db/owners.ts`) are server-only.

Because `DataList` is a server component, column `render` functions live in the page
and may return client leaves (`LocalTime`, `CopyIconButton`, the row checkbox) with
no server-to-client function prop. A column's `kind` is its cell recipe, so pages
never repeat alignment classes. Shared cell recipes are `ownerColumn`
(`components/owner-column.tsx`) and `studentColumn`
(`components/student-column.tsx`).

**Page width.** The four full list pages pass `wide`, so the page column is sized by
the table within a clamp (`PageBody`, `components/page-main.tsx`). **Only the table
may size that column**: every other child `DataList` renders carries
`w-0 min-w-full`, and a new child without it silently widens every list
(`DataList`'s comment). Every `ListTable` card scrolls sideways on overflow, so
embedded and bounded lists (the writing savers, the per-code stats, the usage
dashboard) do not pass `wide`. `ListTable` also has a `footer` row and a `sticky`
mode for the usage dashboard (`docs/dashboard.md`); its comments explain the sticky
border model.

`searchParams` is a `Promise` in Next 16: `await` it. Reading it makes the page
dynamic, which these auth-gated pages are anyway.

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
**Owner** column and an owner dropdown that defaults to the signed-in teacher. The
person filter is a SQL `WHERE`, and the options are their own small query
(`lib/db/owners.ts`).

**"Owner", not "creator".** `novedu_codes.created_by` never changes, but
`novedu_files` and `novedu_images` are append-only, so their active row's
`created_by` is whoever saved the item last. The teacher guide says so, and so do
`docs/files.md` and `docs/images.md`.

**URL grammar.** `?owner=` absent or empty is the signed-in teacher, `all` is every
owner, anything else is a user id taken verbatim (`parseOwner`). The default view
therefore has no query string, and "Clear" (a bare `router.push(pathname)`) lands on
the teacher's own items with no code of its own. The bearer API routes use their own
`mine` param (`docs/api.md`).

**An unknown user id is kept, not defaulted.** A stale bookmark or an owner whose last
item was deleted filters (and finds nothing), and `OwnerFilter` appends it as an
option, so the control never claims a filter the query is not applying. This is the
opposite of `parseSort`, where an unknown key falls back to the default order: here
falling back would hide what the URL asked for.

**Owner queries.** The row query LEFT-JOINs `novedu_user` by value for the display
name (`ownerJoin`). On the owner lists no condition reaches into `novedu_user` (the
search does not match owner names), so the COUNT stays join-free. The option query
gets the list's **base** conditions only, never the active search, or the owner a
teacher just picked could vanish from the dropdown. Both the dropdown and the `owner`
sort key use `ownerLabel`, so the column sorts by what it shows. `/reports` is the
exception: its Student column sorts by the bare joined name (`lib/report-store.ts`).

A page adds the feature with `parseOwner(sp, userId)`, `ownerColumn<Row>()` in its
columns and `<OwnerFilter>` in its filter bar. A selected id equal to the signed-in
teacher's renders as the empty default.

## Multi-delete

Every list gets bulk delete from one shared selection layer
(`components/list-selection.tsx`, `components/selection-column.tsx`), so it looks and
behaves the same everywhere.

**Delete is bulk-only.** "Delete Selected" is the only way to delete a code, file or
image: no per-row trash button, no edit-page delete. The store keeps the per-item
work in one helper taking a `DbExecutor` (`closeActiveFile` in `lib/file-store.ts`,
`closeActiveImage` in `lib/image-store.ts`, `deleteCodeRows` in
`lib/code-stats-store.ts`), and the teacher-gated bulk action
loops it inside one transaction.

**Two pools, no shared transaction.** Drizzle (`novedu_*`) and Mastra (`mastra_*`) use
separate pools. A file delete is one transaction, and an image delete closes its rows in
one transaction and removes the stored bytes afterwards (`docs/images.md`). A code
delete runs its `novedu_*` rows in one transaction but deletes each code's Mastra
threads and messages outside it (`deleteCodesAndData`).

**The selection key is what the action deletes by** (a file name, a code), which may
differ from `DataList`'s `getRowKey` (files key rows by version id). `allIds` and
`selectionColumn` must use the same selection key.

`BulkActionButton` runs a non-delete bulk action over the same selection (the
`/reports` "Mark resolved" and "Reopen", `docs/reports.md`); it is additive and
leaves `DeleteSelectedButton` unchanged.

## Adding a new list

1. Add or extend a store function that takes `{ search?, createdBy?, … }` and filters
   with the one-conditions-array pattern.
2. Make the page `async`, `await searchParams`, query, and map to plain rows.
3. Render `DataList` with your columns, an `actions` button and a `ListFilterBar`
   holding your controls.
4. Add a sibling `loading.tsx` rendering `PageLoading` (`app/page-loading.tsx`).
   Without it the route shows a frozen page while the server query runs.
5. Give each column the right `kind`; a page-specific cell uses inline utilities or
   `components/ui/` primitives, and a recipe used by two pages moves into
   `components/ui/` (`docs/styling.md`).
6. Export a sort-column map from the store, hand it to `parseSort`, give every column
   backed by the query a `sortKey`, and pass `sorting` to `DataList` and `sort` to
   `ListFilterBar` (Sorting).
7. If the rows have an owner, add the owner join and a `list*Owners()` export to the
   store and render `OwnerFilter` (The owner filter).
8. Optionally opt into multi-delete: a bulk store function plus a teacher-gated server
   action reusing the per-item helper, `SelectionProvider` around `DataList`,
   `selectionColumn` first, and `DeleteSelectedButton` in `actions` (Multi-delete).
9. Paginate: COUNT and rows from one `listConditions` through `paginate`, `parsePaging`
   in the page, `pathname`, `params` and `pagination` to `DataList`, and `pageSize` to
   `ListFilterBar` (Pagination).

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

**Select-all is page-scoped.** `SelectionProvider` narrows the selection to the
rendered rows at render time, so neither the count nor the delete payload can carry
a row from another page.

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
list is a different set. `ListFilterBar` keeps the sort and a non-default `size` across
Apply through hidden inputs.

## Remembering the last filter

A teacher who filters `/codes`, opens a code and comes back lands on the list they
left: the browser remembers each list route's last applied query string
(`components/list-filter-memory.ts`), and links back to a list start from it. This
does not bend the firm rule. The URL stays the only filter state the app reads, and
`localStorage` only ever supplies the starting href of a link (`NavMenu`, `BackLink`).
A list page never reads the memory, so a typed, bookmarked or shared URL means what it
says.

`DataList` writes the entry only on the four routed lists; embedded lists never do.
The new engine's list body writes under the same `/codes` key, so both engines share
one remembered filter. What the classic list does not understand from the new engine's
grammar (a comma list, `status`) reads there as no filter.

## The new list engine

`/codes` has a second engine. It keeps every rule above (filter, sort and page in SQL,
state in the URL, page-scoped select-all, bulk-only delete) and changes the screen:
a view picker, row actions that fold into a menu, a filter panel, a summary line, a
bulk bar and rows that fold on a phone. It is deliberately Novedu-sized: a small core
in `components/list/` plus per-list files in `app/codes/_list/`, no generic grid
framework.

The engine imports none of the classic pieces (`components/data-list.tsx`,
`components/list-filter-bar.tsx`, `components/list-selection.tsx`,
`components/selection-column.tsx`, `components/owner-column.tsx`). The small
duplication with the classic selection and pager is deliberate, so either engine can
change without touching the other.

**The filter panel is a draft.** Nothing in it loads the list until Apply (or Enter in
the search field) builds the next URL with `listHref` and navigates; closing the panel
throws the draft away. `listHref` drops `page` and carries everything else.

**A multi-value filter is ONE comma-separated param** (`?module=tutor,quiz`), never a
repeated key, because `carryParams` keeps only a repeated key's first value and the
pager, sort links and filter memory all build on it. `parseMultiParam`
(`components/list/url.ts`) drops unknown values.

**Views.** A view is a use-case column set defined in code (`app/codes/_list/views.ts`)
and picked by `?view=`. The view picker's links keep the filters but drop `sort` and
`page`, since another view has other sortable columns.

**Query columns and page columns.** A query column is read by the list's SQL query and
gets its `sortKey` from the store's sort map; the view's sortable columns are the
allow-list the page hands `parseSort`. A page column is computed after the page is
read, for the visible rows only, and only when the active view shows it; it is never
sortable and shows a dash when its computation fails, never a wrong value. On `/codes`
the page columns are Interactions and the YAML model and reasoning
(`yamlModels`, `lib/activity-llm.ts`).

**Delete stays bulk-only here too**: neither the row menu nor the inline row actions
hold Delete.

**Phones.** Below `md` there is no sideways-scrolling table: each row also renders a
folded cell in the same server pass, and CSS shows one or the other
(`components/list/list-grid.tsx`). No client-side shaping.

**The Classic/New switch** is the `novedu-list-engine` cookie (`lib/list-engine.ts`).
Its action (`lib/list-engine-actions.ts`) is ungated on purpose, since it only stores a
display preference, and it redirects only to a route from `LIST_ENGINE_ROUTES`, never
to a URL from the form, and without the old filter.

### Adding a list to the new engine

1. In the store, take the list's filters as SQL conditions in its `listConditions`,
   multi-value filters as `inArray`.
2. Under `app/<list>/_list/`, write the column catalogue (`sortKey`s from the store's
   sort map, a `fact` for the folded row), the views, the filters, the row actions and
   the list body, following `app/codes/_list/`. Render it from the page behind the
   engine cookie and add the route to `LIST_ENGINE_ROUTES`.
3. Compute page columns only when the view shows them.
