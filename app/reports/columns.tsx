import Link from "next/link";
import type { GridColumn } from "@/components/list/list-grid";
import { Badge } from "@/components/ui/badge";
import type { REPORT_SORT_COLUMNS, ReportListRow } from "@/lib/report-store";
import { LocalTime } from "../local-time";
import { ReactionBadge, type ReportDetail, ReportStatusBadge } from "./report-row-actions";

// The `/reports` inbox's rows and columns (`docs/filtered-lists.md`). The description is
// no column: it can be long, and the details dialog shows it.

/** One report; the details dialog gets the whole snapshot as plain props. */
export interface ReportRow extends ReportDetail {
  id: string;
}

export const toReportRow = (entry: ReportListRow): ReportRow => ({
  id: entry.id,
  kind: entry.kind,
  reaction: entry.reaction,
  duration: entry.duration,
  resolved: entry.resolvedAt !== null,
  createdSeconds: Math.floor(entry.createdAt.getTime() / 1000),
  reporter: entry.displayName ?? entry.userId,
  reporterId: entry.userId,
  description: entry.description,
  code: entry.code,
  codeNote: entry.codeNote,
  threadId: entry.threadId,
  questionText: entry.questionText,
  answerText: entry.answerText,
  feedbackText: entry.feedbackText,
  verdict: entry.verdict,
  hadImages: entry.hadImages,
});

const KIND_LABEL: Record<ReportRow["kind"], string> = {
  chat: "chat",
  "quiz-answer": "quiz answer",
  problem: "technical problem",
};

/** Names the row in its checkbox and its menu. */
export const reportLabel = (row: ReportRow) =>
  `${KIND_LABEL[row.kind]} report from ${row.reporter}`;

/** A red stripe on every open urgent report. */
export const reportRowAccent = (row: ReportRow) =>
  row.reaction === "holysh" && !row.resolved ? "border-l-4 border-l-red-700" : undefined;

const KindBadge = ({ row }: { row: ReportRow }) => (
  <Badge tone={row.kind === "problem" ? "blue" : "neutral"}>{KIND_LABEL[row.kind]}</Badge>
);

const CodeLink = ({ row }: { row: ReportRow }) => (
  <Link href={`/codes/${row.code}`} className="underline" title={row.code}>
    {row.codeNote || row.code}
  </Link>
);

export const REPORT_COLUMNS: GridColumn<ReportRow, keyof typeof REPORT_SORT_COLUMNS>[] = [
  {
    id: "reaction",
    header: "Reaction / duration",
    sortKey: "reaction",
    render: (row) => <ReactionBadge report={row} />,
  },
  {
    id: "kind",
    header: "Kind",
    sortKey: "kind",
    render: (row) => <KindBadge row={row} />,
  },
  {
    id: "code",
    header: "Code",
    sortKey: "code",
    className: "max-w-72 overflow-hidden text-ellipsis whitespace-nowrap",
    render: (row) => <CodeLink row={row} />,
  },
  {
    id: "student",
    header: "Student",
    sortKey: "student",
    className: "max-w-56 overflow-hidden text-ellipsis whitespace-nowrap",
    render: (row) => <span title={row.reporterId}>{row.reporter}</span>,
    fact: (row) => row.reporter,
  },
  {
    id: "created",
    header: "Created",
    sortKey: "created",
    kind: "time",
    render: (row) => <LocalTime seconds={row.createdSeconds} />,
    fact: (row) => <LocalTime seconds={row.createdSeconds} />,
  },
  {
    id: "status",
    header: "Status",
    sortKey: "status",
    render: (row) => <ReportStatusBadge resolved={row.resolved} />,
  },
];

/** Lines 1 and 2 of a folded phone row. */
export const reportFolded = {
  title: (row: ReportRow) => <CodeLink row={row} />,
  meta: (row: ReportRow) => (
    <>
      <ReactionBadge report={row} />
      <KindBadge row={row} />
      <ReportStatusBadge resolved={row.resolved} />
    </>
  ),
};
