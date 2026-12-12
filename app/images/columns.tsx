import type { GridColumn } from "@/components/list/list-grid";
import { ownerColumn } from "@/components/list/owner";
import { Badge } from "@/components/ui/badge";
import { imageContentPath } from "@/lib/image-ref";
import type { IMAGE_SORT_COLUMNS, ImageListRow } from "@/lib/image-store";
import { LocalTime } from "../local-time";

// The `/images` list's rows and columns (`docs/filtered-lists.md`).

/** One active image version. Its owner is the last writer: the table is append-only. */
export interface ImageRow {
  name: string;
  mimeType: string;
  byteSize: number;
  /** The app's own byte route for this version. */
  viewUrl: string;
  credit: string | null;
  updatedSeconds: number;
  createdBy: string;
  ownerName: string | null;
}

export const toImageRow = (entry: ImageListRow): ImageRow => ({
  name: entry.name,
  mimeType: entry.mimeType,
  byteSize: entry.byteSize,
  viewUrl: imageContentPath(entry.id),
  credit: entry.credit,
  updatedSeconds: Math.floor(entry.validFrom.getTime() / 1000),
  createdBy: entry.createdBy,
  ownerName: entry.ownerName,
});

/** A byte count as a short size ("512 B", "1.4 MB"). */
function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(1)} ${units[unit]}`;
}

const MimeBadge = ({ row }: { row: ImageRow }) => (
  <Badge className="font-mono tracking-wide">{row.mimeType}</Badge>
);

export const IMAGE_COLUMNS: GridColumn<ImageRow, keyof typeof IMAGE_SORT_COLUMNS>[] = [
  {
    id: "name",
    header: "Name",
    sortKey: "name",
    className: "whitespace-nowrap font-mono",
    render: (row) => row.name,
  },
  {
    id: "mime",
    header: "Mime",
    sortKey: "mime",
    render: (row) => <MimeBadge row={row} />,
  },
  {
    id: "size",
    header: "Size",
    sortKey: "size",
    className: "whitespace-nowrap tabular-nums",
    render: (row) => formatBytes(row.byteSize),
    fact: (row) => formatBytes(row.byteSize),
  },
  {
    id: "credit",
    header: "Credit",
    sortKey: "credit",
    className: "max-w-64 overflow-hidden text-ellipsis whitespace-nowrap text-foreground/70",
    // No phone fact: the lightbox shows the credit in full.
    render: (row) => (row.credit ? <span title={row.credit}>{row.credit}</span> : "—"),
  },
  ownerColumn<ImageRow>(),
  {
    id: "updated",
    header: "Last updated",
    sortKey: "updated",
    kind: "time",
    render: (row) => <LocalTime seconds={row.updatedSeconds} />,
    fact: (row) => (
      <>
        Updated <LocalTime seconds={row.updatedSeconds} dateOnly />
      </>
    ),
  },
];

/** Lines 1 and 2 of a folded phone row. */
export const imageFolded = {
  title: (row: ImageRow) => <span className="font-mono">{row.name}</span>,
  meta: (row: ImageRow) => <MimeBadge row={row} />,
};
