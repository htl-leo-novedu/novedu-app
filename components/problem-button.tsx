"use client";

import { AlertTriangleIcon } from "@/components/icons";
import { type ReportChoice, ReportForm } from "@/components/report-form";
import { submitProblemReport } from "@/lib/report-actions";
import {
  PROBLEM_DURATION_LABELS,
  PROBLEM_DURATIONS,
  type ProblemDuration,
} from "@/lib/report-types";

// The student-facing "Technical problem" control (GH issue #297): Novedu itself is not
// working. Every module's student page shows it, also when the activity cannot be
// loaded, so it needs nothing but the code. Named and styled apart from `ReportButton`,
// which is about an AI answer.

const DURATION_CHOICES: ReportChoice<ProblemDuration>[] = PROBLEM_DURATIONS.map((value) => ({
  value,
  label: PROBLEM_DURATION_LABELS[value],
}));

export function ProblemButton({ code, className }: { code: string; className?: string }) {
  return (
    <ReportForm
      trigger={
        <>
          <AlertTriangleIcon /> Technical problem
        </>
      }
      title="Report a technical problem"
      intro="Use this when Novedu itself is not working, for example when you get no response or something does not load. It is not for AI answers you disagree with."
      notice="Reports are not anonymous. Your name and what you enter here will be shared with your teacher."
      legend="How long has the problem lasted so far?"
      choices={DURATION_CHOICES}
      submit={(duration, description) => submitProblemReport({ code, duration, description })}
      className={className}
    />
  );
}
