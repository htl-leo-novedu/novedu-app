import type { VariantProps } from "class-variance-authority";
import { CopyIcon, EditIcon, EyeIcon, ShareIcon } from "@/components/icons";
import type { GridColumn } from "@/components/list/list-grid";
import { ownerColumn } from "@/components/list/owner";
import { type RowActionItem, RowActions } from "@/components/list/row-actions";
import { Badge, type badgeVariants } from "@/components/ui/badge";
import { codeModuleLabels, isCodeModule } from "@/lib/code-modules/types";
import { type FileKind, isFileKind } from "@/lib/file-name";
import type { FILE_SORT_COLUMNS, FileListRow } from "@/lib/file-store";
import { quizPreviewPath } from "@/lib/file-url";
import { LocalTime } from "../local-time";

// The `/files` list's rows, columns and row actions (`docs/filtered-lists.md`).

/** One active file, without its content. Its owner is the last writer: the table is append-only. */
export interface FileRow {
  name: string;
  kind: string;
  title: string | null;
  description: string | null;
  updatedSeconds: number;
  createdBy: string;
  ownerName: string | null;
}

export const toFileRow = (entry: FileListRow): FileRow => ({
  name: entry.name,
  kind: entry.kind,
  title: entry.title,
  description: entry.description,
  updatedSeconds: Math.floor(entry.validFrom.getTime() / 1000),
  createdBy: entry.createdBy,
  ownerName: entry.ownerName,
});

// Module kinds use the module's pill colour, as on the codes list; `fragment` is the
// one kind without a module and gets its own hue.
const KIND_TONES: Record<FileKind, VariantProps<typeof badgeVariants>["tone"]> = {
  tutor: codeModuleLabels.tutor.tone,
  quiz: codeModuleLabels.quiz.tone,
  writing: codeModuleLabels.writing.tone,
  coding: codeModuleLabels.coding.tone,
  robot: codeModuleLabels.robot.tone,
  fragment: "purple",
};

const KindBadge = ({ kind }: { kind: string }) => (
  <Badge caps solid tone={isFileKind(kind) ? KIND_TONES[kind] : "green"}>
    {kind}
  </Badge>
);

export const FILE_COLUMNS: GridColumn<FileRow, keyof typeof FILE_SORT_COLUMNS>[] = [
  {
    id: "name",
    header: "Name",
    sortKey: "name",
    className: "whitespace-nowrap font-mono",
    render: (row) => row.name,
  },
  {
    id: "kind",
    header: "Kind",
    sortKey: "kind",
    render: (row) => <KindBadge kind={row.kind} />,
  },
  {
    id: "title",
    header: "Title",
    sortKey: "title",
    className: "max-w-104 overflow-hidden text-ellipsis whitespace-nowrap",
    render: (row) => <span title={row.description ?? undefined}>{row.title ?? "—"}</span>,
    fact: (row) => row.title,
  },
  ownerColumn<FileRow>(),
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
export const fileFolded = {
  title: (row: FileRow) => <span className="font-mono">{row.name}</span>,
  meta: (row: FileRow) => <KindBadge kind={row.kind} />,
};

/** A row's actions. `url` is the file's public URL, which an activity code points at. */
export function FileRowActions({ row, url }: { row: FileRow; url: string }) {
  const items: RowActionItem[] = [
    { kind: "copy-text", label: "Copy URL", text: url, icon: <CopyIcon /> },
  ];
  // A fragment library is no activity, so there is no code to create for it.
  if (isCodeModule(row.kind)) {
    items.push({
      kind: "link",
      label: "Create code",
      href: `/codes/new?module=${row.kind}&file=${encodeURIComponent(url)}`,
      icon: <ShareIcon />,
    });
  }
  if (row.kind === "quiz") {
    items.push({
      kind: "link",
      label: "Preview Quiz Questions",
      href: quizPreviewPath(url),
      icon: <EyeIcon />,
    });
  }
  items.push({
    kind: "link",
    label: "Edit file",
    href: `/files/edit/${row.name}`,
    icon: <EditIcon />,
  });
  return <RowActions label={`Actions for ${row.name}`} items={items} />;
}
