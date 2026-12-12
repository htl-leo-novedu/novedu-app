import { ArrowUpDownIcon } from "@/components/icons";
import { ActionMenu } from "@/components/list/action-menu";
import type { GridColumn, GridSorting } from "@/components/list/list-grid";
import { sortMenuItems } from "@/components/list/sorting";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The phone toolbar's Sort button: folded rows have no column headers to sort by. */
export function SortMenu<T>({
  columns,
  sorting,
  defaultLabel,
}: {
  columns: GridColumn<T>[];
  sorting: GridSorting;
  /** The list's default order in words. */
  defaultLabel: string;
}) {
  return (
    <ActionMenu
      label="Sort"
      items={sortMenuItems(columns, sorting, defaultLabel)}
      triggerClassName={cn(buttonVariants({ variant: "outline" }), "w-9 px-0")}
    >
      <ArrowUpDownIcon />
      <span className="sr-only">Sort</span>
    </ActionMenu>
  );
}
