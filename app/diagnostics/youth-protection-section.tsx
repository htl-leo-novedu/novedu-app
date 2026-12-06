import { bannerVariants } from "@/components/ui/banner";
import type { SectionState, YouthProtectionFailures } from "@/lib/diagnostics-shape";

// The youth protection warning of the diagnostics page (docs/youth-protection.md):
// every check that could not run let a student message through unchecked (fail
// open), and the breaker's skipped checks count the same. Shown only when something
// failed in the range; telemetry is sampled, so the counts are estimates and the
// warning is best-effort. A rejected credential also shows on the teachers' start
// page; this is where the transient failures are seen.
export async function YouthProtectionSection({
  youthProtection,
}: {
  youthProtection: Promise<SectionState<YouthProtectionFailures>>;
}) {
  const section = await youthProtection;
  if (section.state === "empty") return null;
  if (section.state === "unavailable") {
    return (
      <p
        className={bannerVariants({ tone: "neutral" })}
        data-testid="diagnostics-youth-protection"
        data-state="unavailable"
      >
        Youth protection failures: unavailable ({section.failure}).
      </p>
    );
  }
  const { unchecked, groups } = section.data;
  return (
    <div
      className={bannerVariants({ tone: "warning" })}
      role="alert"
      data-testid="diagnostics-youth-protection"
      data-state="ok"
    >
      <p className="font-semibold">
        Youth protection: about {unchecked.toLocaleString("en-US")} student{" "}
        {unchecked === 1 ? "message" : "messages"} went through unchecked in this range.
      </p>
      <p>
        A check that times out, fails or is skipped after repeated failures lets the message
        through. By failure and surface:{" "}
        {groups
          .map(
            (g) =>
              `${g.surface === "probe" ? "boot credential check" : g.surface} ${g.failure} ${g.count.toLocaleString("en-US")}`,
          )
          .join(", ")}
        .
      </p>
    </div>
  );
}
