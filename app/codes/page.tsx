import { AccessDenied } from "@/components/notice";
import { Main } from "@/components/page-main";
import type { ParamRecord } from "@/lib/db/paging";
import { isEffectiveTeacher } from "@/lib/student-mode";
import { CodesList } from "./_list/codes-list";

// Teacher-only: the list of ALL codes (`docs/filtered-lists.md`). "Effective"
// teacher: a teacher in student mode is denied like a student.
export default async function CodesPage({ searchParams }: { searchParams: Promise<ParamRecord> }) {
  if (!(await isEffectiveTeacher())) {
    return (
      <Main>
        <AccessDenied />
      </Main>
    );
  }
  return <CodesList sp={await searchParams} />;
}
