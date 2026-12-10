import type { ReactNode } from "react";
import { formatCompact, formatCount, formatUsd } from "@/components/charts/format";
import { DashboardCard, DataUnavailable, EmptyRange } from "@/components/dashboard-ui";
import { HelpTip } from "@/components/help-tip";
import { StatTile } from "@/components/ui/stat-tile";
import type { UsageRange } from "@/lib/usage-range";
import { getYouthProtectionUsage } from "@/lib/usage-stats-store";
import { youthProtectionStatus } from "@/lib/youth-protection/screen";

// The youth protection card (docs/dashboard.md): answered checks, their Decisions
// input tokens and a cost estimate over the range, across all codes. Kept apart from
// the chat panels, whose tokens and cost describe the chat's LLM. Async server
// component behind its own Suspense boundary.

/**
 * OpenAI's list price for the Decisions API on gpt-6-luna: $0.10 per 1M input
 * tokens; output is not charged. The Azure invoice may differ slightly (EU zone).
 */
export const YP_USD_PER_INPUT_TOKEN = 0.1 / 1_000_000;

export const YP_TITLE = "Youth protection";
const SUBTITLE = "Every new student message is checked before a model sees it.";

/** A per-check cost of a fraction of a cent, to one significant digit: `$0.001`. */
const roughUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumSignificantDigits: 1,
});

function Sub({ children }: { children: string }) {
  return <span className="mt-1.5 block text-xs font-normal text-foreground/60">{children}</span>;
}

export async function YouthProtectionSection({ range, now }: { range: UsageRange; now: Date }) {
  const usage = await getYouthProtectionUsage({ range, now });
  const off = youthProtectionStatus() === "off";

  let body: ReactNode;
  if (!usage) body = <DataUnavailable />;
  else if (usage.checks === 0) {
    body = off ? (
      <p className="py-8 text-center text-sm text-warning">
        Youth protection is off on this server, so nothing is checked or counted.
      </p>
    ) : (
      <EmptyRange>No youth protection checks in this range.</EmptyRange>
    );
  } else {
    const cost = usage.inputTokens * YP_USD_PER_INPUT_TOKEN;
    const perCheck = (n: number) => n / usage.checks;
    body = (
      <>
        <dl className="flex flex-wrap gap-4">
          <StatTile
            data-testid="usage-yp-checks"
            className="flex-1"
            label="Checks"
            value={formatCount(usage.checks)}
          />
          <StatTile
            data-testid="usage-yp-tokens"
            className="flex-1"
            label="Input tokens"
            value={
              <>
                {formatCompact(usage.inputTokens)}
                <Sub>{`≈ ${formatCompact(perCheck(usage.inputTokens))} per check`}</Sub>
              </>
            }
          />
          <StatTile
            data-testid="usage-yp-cost"
            className="flex-1"
            label="Estimated cost"
            value={
              <>
                {formatUsd(cost)}
                <Sub>{`≈ ${roughUsd.format(perCheck(cost))} per check`}</Sub>
              </>
            }
          />
        </dl>
        <p className="mt-3 border-t border-foreground/15 pt-2 text-xs text-foreground/60">
          A rough estimate at OpenAI's list price for the Decisions API, $0.10 per 1M input tokens.
          Output is free. The Azure invoice may differ slightly.
        </p>
      </>
    );
  }

  return (
    <DashboardCard
      data-testid="usage-youth-protection"
      title={YP_TITLE}
      subtitle={SUBTITLE}
      action={
        <HelpTip label="About these numbers" icon="help">
          Each check is one call to the youth protection model, counted when it returns a verdict,
          blocked or not. Failed and skipped checks use no tokens and are not counted; they are on
          the Diagnostics page.
        </HelpTip>
      }
    >
      {body}
    </DashboardCard>
  );
}
