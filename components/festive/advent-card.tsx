import {
  HOME_CARD,
  HOME_CARD_PAD,
  HOME_MUTED,
  HOME_SECTION_TITLE,
  plural,
  shortDayLabel,
} from "@/app/_home/home-ui";
import { META_LABEL } from "@/components/ui/meta-label";
import { todayLocal } from "@/lib/achievements/time";
import { loadStudentUsage } from "@/lib/student-facts-store";
import { cn } from "@/lib/utils";
import { CookieIcon } from "./decor";
import {
  adventSeason,
  adventSundays,
  type CandleState,
  type CookieSlot,
  festiveSeasonOf,
} from "./season";

// The Advent card (README.md in this folder): the student's own tree — baubles
// for active Advent days, a candle on a branch tip for every Advent week — and
// cookie jar for this season. It exists only from the first Sunday of Advent to
// 6 January and only under the festive theme (`christmas:`). It reads the
// student's usage days itself, so the start page's own data stays untouched;
// without them it renders nothing. Rewards are pinned, never popped: no motion,
// no overlay.

export async function AdventSection({ userId }: { userId: string }) {
  const today = todayLocal(new Date());
  const season = festiveSeasonOf(today);
  if (season === undefined) return null;
  const usage = await loadStudentUsage(userId);
  if (!usage) return null;
  const advent = adventSeason(usage, season, today);
  return (
    <section
      aria-labelledby="home-advent"
      data-testid="advent-section"
      className={cn(HOME_CARD, "christmas:flex hidden flex-col sm:flex-row")}
    >
      <div className="flex flex-none items-end justify-center border-foreground/15 px-6 pt-5 max-sm:border-b sm:border-r sm:pb-4">
        <AdventTree
          ornaments={advent.ornaments.length}
          slots={advent.adventDays}
          candles={advent.candles}
        />
      </div>
      <div className={cn(HOME_CARD_PAD, "flex min-w-0 flex-1 flex-col gap-5")}>
        <div className="flex flex-col gap-1">
          <h2 id="home-advent" className={cn(HOME_SECTION_TITLE, "text-lg")}>
            Your Advent {advent.year}
          </h2>
          <p className={cn(HOME_MUTED, "max-w-prose")}>
            Every day you're active in Advent hangs a bauble on your tree. Be active on any day of
            an Advent week, and that week's candle on the tree lights up. Only you can see them.
          </p>
        </div>
        <AdventSundays year={advent.year} candles={advent.candles} />
        <CookieJar cookies={advent.cookies} slots={advent.cookieSlots} />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// The tree: three tiers with a lit and a shaded side, a gold garland across
// each, a star on top, and one slot per Advent day. Filled slots are baubles in
// berry, gold and snow; open slots are quiet rings, so the tree shows how much
// of Advent is still ahead. Every shape is exact geometry (viewBox 200 × 236).

/** Bauble slots in fill order — scattered over the tiers so a few already look dressed. */
const SLOTS: readonly [number, number][] = [
  [100, 80],
  [84, 144],
  [122, 176],
  [72, 124],
  [108, 66],
  [146, 184],
  [96, 180],
  [118, 122],
  [80, 82],
  [104, 200],
  [60, 142],
  [132, 140],
  [68, 176],
  [92, 58],
  [114, 158],
  [50, 196],
  [96, 126],
  [121, 84],
  [156, 198],
  [88, 104],
  [140, 166],
  [76, 198],
  [108, 146],
  [100, 46],
  [64, 160],
  [112, 100],
  [132, 198],
  [90, 160],
];

const BAUBLE_FILL = ["fill-festive-berry", "fill-gold", "fill-festive-snow"] as const;

/** A tier: apex, base line, half width; the base bows down a little. */
const TIERS = [
  { apex: 26, base: 94, half: 46 },
  { apex: 60, base: 150, half: 68 },
  { apex: 108, base: 210, half: 90 },
] as const;

function tierPath({ apex, base, half }: (typeof TIERS)[number]): string {
  return `M100 ${apex} L${100 + half} ${base} Q100 ${base + 12} ${100 - half} ${base} Z`;
}

/** The shaded right half of a tier: apex, the right base corner, the bow's middle. */
function shadePath({ apex, base, half }: (typeof TIERS)[number]): string {
  return `M100 ${apex} L${100 + half} ${base} Q${100 + half / 2} ${base + 6} 100 ${base + 6} Z`;
}

/** A garland across a tier, two thirds of the way down. */
function garlandPath({ apex, base, half }: (typeof TIERS)[number]): string {
  const y = apex + (base - apex) * 0.62;
  const w = half * 0.62;
  return `M${100 - w} ${y - 6} Q100 ${y + 10} ${100 + w} ${y + 2}`;
}

/**
 * The four Advent candles, clipped on the branch tips of the two upper tiers:
 * week 1 and 2 on the top tier, 3 and 4 on the middle one, left then right.
 */
const CANDLE_TIPS: readonly [number, number][] = [
  [58, 93],
  [142, 93],
  [36, 149],
  [164, 149],
];

function TreeCandle({ x, y, state }: { x: number; y: number; state: CandleState }) {
  return (
    <g data-candle={state} transform={`translate(${x} ${y}) scale(1.45) translate(${-x} ${-y})`}>
      {state === "lit" ? (
        <>
          <circle cx={x} cy={y - 16.5} r="6" className="fill-gold/20" />
          <path
            d={`M${x} ${y - 22}c1.7 2 2.4 3.3 2.4 4.4a2.4 2.4 0 0 1-4.8 0c0-1.1.7-2.4 2.4-4.4z`}
            className="fill-gold"
          />
          <path
            d={`M${x} ${y - 18.6}c.6.8.9 1.3.9 1.7a.9.9 0 0 1-1.8 0c0-.4.3-.9.9-1.7z`}
            className="fill-festive-snow"
          />
        </>
      ) : null}
      <path d={`M${x} ${y - 14}v1.8`} className="stroke-festive-trunk" strokeWidth="0.9" />
      <rect
        x={x - 2.6}
        y={y - 12.2}
        width="5.2"
        height="10.4"
        rx="1"
        className={cn(
          state === "upcoming"
            ? "fill-festive-snow/35 stroke-festive-snow/70"
            : "fill-festive-snow stroke-foreground/15",
        )}
        strokeWidth="0.6"
        strokeDasharray={state === "upcoming" ? "1.5 1.2" : undefined}
      />
      <rect x={x - 3.4} y={y - 2.2} width="6.8" height="2.6" rx="0.8" className="fill-gold" />
    </g>
  );
}

function AdventTree({
  ornaments,
  slots,
  candles,
}: {
  ornaments: number;
  slots: number;
  candles: CandleState[];
}) {
  const shown = SLOTS.slice(0, Math.min(slots, SLOTS.length));
  const filled = Math.min(ornaments, shown.length);
  return (
    <svg
      viewBox="0 0 200 236"
      role="img"
      aria-label={`Your Advent tree: ${filled} of ${shown.length} baubles, ${plural(
        candles.filter((c) => c === "lit").length,
        "candle",
        "candles",
      )} of 4 lit`}
      className="h-56 w-auto sm:h-60"
    >
      <ellipse cx="100" cy="228" rx="70" ry="5" className="fill-foreground/8" />
      <rect x="90" y="206" width="20" height="22" rx="2" className="fill-festive-trunk" />
      {TIERS.map((tier) => (
        <g key={tier.apex}>
          <path d={tierPath(tier)} className="fill-festive-pine" />
          <path d={shadePath(tier)} className="fill-festive-pine-deep" />
          <path
            d={garlandPath(tier)}
            className="fill-none stroke-gold/70"
            strokeWidth="1.6"
            strokeLinecap="round"
          />
        </g>
      ))}
      {shown.map(([x, y], i) =>
        i < filled ? (
          <g key={`${x}-${y}`} data-bauble="filled">
            <circle cx={x} cy={y} r="5.6" className={BAUBLE_FILL[i % BAUBLE_FILL.length]} />
            <circle cx={x - 1.8} cy={y - 1.9} r="1.4" className="fill-white/55" />
          </g>
        ) : (
          <circle
            key={`${x}-${y}`}
            data-bauble="open"
            cx={x}
            cy={y}
            r="3.8"
            className="fill-none stroke-white/25"
            strokeWidth="1.2"
          />
        ),
      )}
      {candles.map((state, i) => {
        const [x, y] = CANDLE_TIPS[i] ?? [100, 100];
        return <TreeCandle key={`${x}-${y}`} x={x} y={y} state={state} />;
      })}
      <path
        d="M100 6l4.1 8.3 9.2 1.3-6.6 6.5 1.5 9.1-8.2-4.3-8.2 4.3 1.5-9.1-6.6-6.5 9.2-1.3z"
        className="fill-gold"
      />
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The Advent Sundays: the dates the candles stand for (computed for every year —
// lib/achievements/season.ts), each with its candle's state as a small flame.

const ORDINAL = ["1st", "2nd", "3rd", "4th"];

const CANDLE_LABEL: Record<CandleState, string> = {
  upcoming: "still to come",
  unlit: "not lit",
  lit: "lit",
};

function AdventSundays({ year, candles }: { year: number; candles: CandleState[] }) {
  const sundays = adventSundays(year);
  return (
    <div className="flex flex-col gap-2">
      <h3 className={META_LABEL}>Candles</h3>
      <ol className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {candles.map((state, i) => (
          <li
            key={sundays[i]}
            data-week={state}
            className="inline-flex items-center gap-1.5"
            aria-label={`${ORDINAL[i]} week of Advent, from ${shortDayLabel(sundays[i] ?? "")}: candle ${CANDLE_LABEL[state]}`}
          >
            <svg viewBox="0 0 10 14" aria-hidden="true" focusable="false" className="h-3.5 w-2.5">
              <path
                d="M5 1c2.4 2.8 3.4 4.6 3.4 6.2a3.4 3.4 0 0 1-6.8 0C1.6 5.6 2.6 3.8 5 1z"
                className={cn(
                  state === "lit" && "fill-gold",
                  state === "unlit" && "fill-foreground/25",
                  state === "upcoming" && "fill-none stroke-foreground/35",
                )}
                strokeWidth="1"
              />
            </svg>
            <span className="font-medium">{ORDINAL[i]} Advent</span>
            <span className="text-foreground/65 tabular-nums">
              {shortDayLabel(sundays[i] ?? "")}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ---------------------------------------------------------------------------
// The cookie jar: one slot per December day, like the tree's bauble slots — a
// baked cookie for an active day, a faint one for a day that passed, a dashed
// ring for a day still ahead. The row wraps on narrow cards.

const COOKIE_LABEL: Record<CookieSlot, string> = {
  baked: "baked",
  missed: "missed",
  ahead: "still ahead",
};

function CookieJar({ cookies, slots }: { cookies: number; slots: CookieSlot[] }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className={META_LABEL}>Cookie jar</h3>
      <ol
        className="flex max-w-full flex-wrap gap-1"
        aria-label={`Cookie jar: ${plural(cookies, "cookie", "cookies")} baked in December`}
      >
        {slots.map((slot, i) => (
          <li
            // biome-ignore lint/suspicious/noArrayIndexKey: one slot per December day
            key={i}
            data-cookie={slot}
            title={`${i + 1} Dec: ${COOKIE_LABEL[slot]}`}
            className="grid size-5 flex-none place-items-center"
          >
            {slot === "ahead" ? (
              <span className="size-[70%] rounded-full border border-foreground/25 border-dashed" />
            ) : (
              <CookieIcon
                className={cn(
                  "size-full",
                  slot === "baked"
                    ? "fill-festive-cookie/25 text-festive-cookie"
                    : "text-foreground/20",
                )}
              />
            )}
          </li>
        ))}
      </ol>
      <p className={HOME_MUTED}>
        {cookies > 0
          ? `${plural(cookies, "cookie", "cookies")} baked: one for every day you're active in December.`
          : "Be active on a day in December to bake your first cookie."}
      </p>
    </div>
  );
}
