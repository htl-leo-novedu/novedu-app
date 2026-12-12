import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

// The app's small column-driven table, for the rows a page embeds: the per-code
// statistics, the writing savers, the coding keys, the usage dashboard, diagnostics. A
// list page with filters, sorting and paging is `components/list/` instead
// (`docs/filtered-lists.md`). A SERVER component: `render` functions stay server-side and
// may return client leaf components, which hydrate normally.

export type ListColumnKind = "numeric" | "time" | "actions";

// The table chrome — private: every table renders through <ListTable>.
const TABLE_CLASSES = "w-full border-collapse text-sm";
const TH_CLASSES =
  "border-foreground/25 border-b-2 bg-foreground/5 px-3 py-2 text-left font-semibold text-foreground/70 text-xs uppercase tracking-wide";
const TD_CLASSES = "border-foreground/15 border-b px-3 py-2 align-middle";
// The footer row (a totals line): the header's weight and tint, a heavy rule above.
const TF_CLASSES = "border-foreground/25 border-t-2 bg-foreground/5 px-3 py-2 font-semibold";

// Sticky mode pins the header and the footer while the body scrolls inside the
// table card (its height capped by the caller). Two things change for it:
//   - The separate border model: under `border-collapse` the table, not the cell,
//     paints the borders, so a pinned cell would leave its rule behind. Only the
//     bottom/top rules are set, so nothing doubles (the last body row drops its
//     hairline, see the card below).
//   - An opaque cell background: the `foreground/5` tint would let the scrolling
//     rows show through, so it is painted as a flat gradient layer over the card
//     colour, which looks the same and hides what is beneath.
const STICKY_TABLE_CLASSES = "border-separate border-spacing-0";
const STICKY_CELL_CLASSES = "z-1 bg-card bg-linear-to-r from-foreground/5 to-foreground/5";

// Built-in cell recipes so pages don't repeat alignment classes per column:
// numeric = right-aligned and snug (header right-aligned too), time = no wrap,
// actions = a right-aligned row of icon buttons in a snug column.
const HEADER_KIND_CLASSES: Record<ListColumnKind, string> = {
  numeric: "text-right",
  time: "",
  actions: "w-[1%]",
};

const CELL_KIND_CLASSES: Record<ListColumnKind, string> = {
  numeric: "w-[1%] whitespace-nowrap text-right",
  time: "whitespace-nowrap",
  actions: "flex items-center justify-end gap-2 whitespace-nowrap",
};

export interface ListColumn<T> {
  /** Header cell content. */
  header: ReactNode;
  /** Body cell content for one row (returns the cell content, not the <td>). */
  render: (row: T) => ReactNode;
  /** Built-in cell recipe for the column (alignment, wrapping, width). */
  kind?: ListColumnKind;
  /** Optional extra classes on the <td>, cn-merged after the kind recipe. */
  className?: string;
  /** Optional extra classes on the <th>, cn-merged after the kind recipe. */
  headerClassName?: string;
  /**
   * Footer cell content (e.g. a column total). The table renders a footer row when
   * any column sets one; a column without it gets an empty cell there.
   */
  footer?: ReactNode;
  /** Visually hide the header label (e.g. the trailing Actions column). */
  srOnlyHeader?: boolean;
}

export function ListTable<T>({
  rows,
  getRowKey,
  columns,
  sticky,
  className,
}: {
  rows: T[];
  getRowKey: (row: T) => string;
  columns: ListColumn<T>[];
  /**
   * Pin the header (and the footer row, if any) while the body scrolls. Only
   * meaningful with a height cap on the card, passed as `className` (e.g.
   * `max-h-80`): the card is the scroll container the cells stick to.
   */
  sticky?: boolean;
  /** Extra classes on the table card (the scroll container), cn-merged. */
  className?: string;
}) {
  // Cell classes vary only by COLUMN, so merge them once per column here
  // instead of once per cell inside the row loop.
  const headerProps = columns.map((column) => ({
    scope: "col" as const,
    className: cn(
      TH_CLASSES,
      sticky && cn(STICKY_CELL_CLASSES, "sticky top-0"),
      column.kind && HEADER_KIND_CLASSES[column.kind],
      column.srOnlyHeader && "w-[1%]",
      column.headerClassName,
    ),
  }));
  const cellClasses = columns.map((column) =>
    cn(TD_CLASSES, column.kind && CELL_KIND_CLASSES[column.kind], column.className),
  );
  const hasFooter = columns.some((column) => column.footer !== undefined);
  const footerClasses = columns.map((column) =>
    cn(
      TF_CLASSES,
      sticky && cn(STICKY_CELL_CLASSES, "sticky bottom-0"),
      column.kind && CELL_KIND_CLASSES[column.kind],
      column.className,
    ),
  );

  return (
    // The white card holding every table: rounded, and the last row drops its hairline so it doesn't double the card edge.
    // The card is also the horizontal SCROLLER — a scroll container clips exactly
    // like `overflow-hidden`, but a table wider than its column stays reachable
    // instead of being cut off; the scrollbar renders on the card's bottom edge
    // only when it overflows.
    <div
      className={cn(
        "overflow-x-auto rounded-xl border border-foreground/10 bg-card shadow-xs [&_tbody_tr:last-child>td]:border-b-0",
        className,
      )}
    >
      <table className={cn(TABLE_CLASSES, sticky && STICKY_TABLE_CLASSES)}>
        <thead>
          <tr>
            {columns.map((column, index) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: columns are static per render — the index is a stable identity
              <th key={index} {...headerProps[index]}>
                {column.srOnlyHeader ? (
                  <span className="sr-only">{column.header}</span>
                ) : (
                  column.header
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowKey(row)}>
              {columns.map((column, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: columns are static per render — the index is a stable identity
                <td key={index} className={cellClasses[index]}>
                  {column.render(row)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
        {hasFooter ? (
          <tfoot>
            <tr>
              {columns.map((column, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: columns are static per render — the index is a stable identity
                <td key={index} className={footerClasses[index]}>
                  {column.footer}
                </td>
              ))}
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
  );
}
