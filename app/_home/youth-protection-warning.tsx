import { AlertTriangleIcon } from "@/components/icons";
import { bannerVariants } from "@/components/ui/banner";
import { cn } from "@/lib/utils";
import { youthProtectionStatus } from "@/lib/youth-protection/screen";

// The teachers' start-page warning (docs/youth-protection.md, "What teachers see"): shown
// whenever the youth protection check is off (no configuration: CI, the demo image,
// most local runs) or broken (a rejected credential, a wrong tenant, deployment or
// endpoint; until the next success).
// Never hidden, also not in the demo image. Transient failures do not show here; they
// are on the Diagnostics page.
export function YouthProtectionWarning() {
  if (youthProtectionStatus() === "on") return null;
  return (
    <div
      className={cn(bannerVariants({ tone: "warning" }), "flex gap-3")}
      role="alert"
      data-testid="youth-protection-warning"
    >
      <AlertTriangleIcon className="mt-0.5 size-5 shrink-0" />
      <div className="flex flex-col gap-1">
        <p className="font-semibold">
          Novedu runs without youth protection. If this is unexpected, talk to your Novedu system
          admin.
        </p>
        <p lang="de">
          Novedu läuft ohne Jugendschutz. Falls das unerwartet ist, wenden Sie sich bitte an Ihre
          Novedu-Systemadministration.
        </p>
      </div>
    </div>
  );
}
