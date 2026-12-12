import Form from "next/form";
import Link from "next/link";
import { type ListColumn, ListTable } from "@/components/list-table";
import { studentColumn } from "@/components/student-column";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { listSavers, type Saver } from "@/lib/writing-store";
import { LocalTime } from "../../local-time";

// The Writing module's teacher review: a list of the students who SAVED text for
// this code (newest save first), each row carrying a "View" link to that student's
// text page (matching the View action in ConversationStats for tutor/quiz).
// Reading the saved text is the point — the chat is secondary, so its per-student
// count is just one column and the conversations themselves live on the student
// page. Saved-text LENGTH is not a column: it would mean loading every essay body
// just to render the list, so it is shown on the student page instead.
//
// Each row shows the student's display name (resolved from `novedu_user` via
// `listSavers`' LEFT JOIN) through the shared `studentColumn`, falling back to the
// raw user id when no name has been recorded yet; the user id is always the `title`
// so a teacher can still read it on hover. The search box is a plain GET form on this
// page (`?q=`); the DATABASE filters by name OR user id.
//
// SERVER COMPONENT: reads the database via `listSavers`. The writing descriptor in
// lib/code-modules/writing.ts calls this as a plain function so no JSX lives in
// that server-only .ts file. Access is ROLE-gated upstream (the /codes/[code] page
// calls requireTeacherPage()); only a non-anonymous writing code reaches here (an
// anonymous one has no savers and renders the conversation stats instead).

const seconds = (date: Date) => Math.floor(date.getTime() / 1000);

export async function WritingSaversList({ code, search = "" }: { code: string; search?: string }) {
  const savers = await listSavers(code, { search });
  const isFiltered = search.trim() !== "";
  const detailPath = `/codes/${code}`;

  const columns: ListColumn<Saver>[] = [
    studentColumn<Saver>(),
    {
      header: "Saved",
      kind: "time",
      render: (row) => <LocalTime seconds={seconds(row.textUpdatedAt)} />,
    },
    {
      header: "Conversations",
      kind: "numeric",
      render: (row) => row.conversationCount,
    },
    {
      header: "Actions",
      srOnlyHeader: true,
      kind: "actions",
      render: (row) => (
        <Link
          href={`/codes/${code}/s/${encodeURIComponent(row.userId)}`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
          data-testid="saver-link"
        >
          View
        </Link>
      ),
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <Form action={detailPath} className="flex flex-wrap items-center gap-2">
        <Input
          // Starts over when the applied search changes (Clear, the Back button).
          key={search}
          type="search"
          name="q"
          className="w-72"
          placeholder="Student name"
          defaultValue={search}
          aria-label="Search students"
        />
        <Button type="submit" variant="outline">
          Search
        </Button>
        {isFiltered ? (
          <Link href={detailPath} className="text-sm underline">
            Clear
          </Link>
        ) : null}
      </Form>

      {savers.length === 0 ? (
        <p>
          {isFiltered
            ? "No students match your search."
            : "Nothing yet — a student appears here once they save their text."}
        </p>
      ) : (
        <ListTable rows={savers} getRowKey={(row) => row.userId} columns={columns} />
      )}
    </div>
  );
}
