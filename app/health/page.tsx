import { AccessDenied } from "@/components/notice";
import { Main } from "@/components/page-main";
import { foundryConfigured } from "@/lib/llm/foundry-endpoint";
import { openrouterConfigured } from "@/lib/llm/openrouter-endpoint";
import { scchConfigured } from "@/lib/scch-endpoint";
import { getSession } from "@/lib/session";
import { getTeacherView } from "@/lib/student-mode";
import { getBuildInfo } from "@/lib/version";
import { HealthDashboard } from "./health-dashboard";

// Teacher-only diagnostics. This server component only gates access and
// supplies the cheap, locally-known facts (session user, teacher role); the
// connectivity probes are fetched asynchronously by the client dashboard from
// /api/health so navigating here is instant even when a dependency times out.
// "Effective" teacher: a teacher in student mode is denied like a student.
export const dynamic = "force-dynamic";

export default async function HealthPage() {
  const { realTeacher, effectiveTeacher } = await getTeacherView();
  if (!effectiveTeacher) {
    return (
      <Main>
        <AccessDenied />
      </Main>
    );
  }

  const session = await getSession();
  const userLabel = session?.user
    ? [session.user.name, session.user.email].filter(Boolean).join(" — ")
    : "Not signed in";

  return (
    <Main>
      <HealthDashboard
        userLabel={userLabel}
        isTeacher={realTeacher}
        build={getBuildInfo()}
        scchConfigured={scchConfigured()}
        foundryConfigured={foundryConfigured()}
        openrouterConfigured={openrouterConfigured()}
      />
    </Main>
  );
}
