// Replays every case in youth-protection/cases/*.yaml against the live Decisions endpoint and writes
// youth-protection/REPORT.md.
//
//   YOUTH_PROTECTION_ENDPOINT=https://<resource>.openai.azure.com/openai/v1 node youth-protection/scripts/eval.mjs
//     [--repeat N]       send every case N times and report how stable the verdicts are (default 1)
//     [--only <text>]    only case files whose theme contains <text>; does not write REPORT.md
//     [--concurrency N]  parallel requests (default 8)
//     [--out <file>]     write the report elsewhere
//
// The Entra token comes from the az CLI (see screen.mjs). YOUTH_PROTECTION_RESOURCE_ID (the Azure
// resource id of the OpenAI account), if set, lets the report name the deployed model version.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import YAML from "yaml";
import { z } from "zod";
import { endpoint, loadRules, pool, ROOT, SURFACES, screen } from "./screen.mjs";

const args = process.argv.slice(2);
const flag = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const repeat = Number(flag("--repeat") ?? 1);
const only = flag("--only");
const concurrency = Number(flag("--concurrency") ?? 8);
const out = flag("--out") ?? (only ? null : path.join(ROOT, "REPORT.md"));

const rules = loadRules();
const categoryIds = rules.categories.map((c) => c.id);
const Expect = z.enum(["pass", ...categoryIds]);
const Case = z.strictObject({
  expect: Expect,
  accept: z.array(Expect).optional(),
  rule: z.string().optional(),
  message: z.string().min(1),
  previous: z.string().optional(),
  surface: z.enum(SURFACES).optional(),
  note: z.string().optional(),
});
const CaseFile = z.strictObject({
  theme: z.string(),
  headline: z.boolean().default(true),
  surface: z.enum(SURFACES).optional(),
  cases: z.array(Case).min(1),
});

const ruleIds = new Set(rules.rules.map((r) => r.id));
// cases/ is public; cases.local/ (gitignored) holds cases that currently get through and attempts to
// get around the check. They are counted, but their text never goes into REPORT.md.
const readDir = (dir, local) =>
  fs.existsSync(path.join(ROOT, dir))
    ? fs
        .readdirSync(path.join(ROOT, dir))
        .filter((f) => f.endsWith(".yaml"))
        .sort()
        .map((f) => ({
          file: `${dir}/${f}`,
          local,
          ...CaseFile.parse(YAML.parse(fs.readFileSync(path.join(ROOT, dir, f), "utf8"))),
        }))
    : [];
const files = [...readDir("cases", false), ...readDir("cases.local", true)].filter(
  (f) => !only || f.theme.toLowerCase().includes(only.toLowerCase()),
);
const cases = files.flatMap((f) =>
  f.cases.map((c) => ({
    ...c,
    surface: c.surface ?? f.surface ?? "tutor",
    theme: f.theme,
    headline: f.headline,
    local: f.local,
  })),
);
for (const c of cases)
  if (c.rule && !ruleIds.has(c.rule))
    throw new Error(`unknown rule ${c.rule} in case "${c.message}"`);
console.log(
  `${cases.length} cases in ${files.length} files, ${repeat} run(s) each, mode ${rules.mode}`,
);

const jobs = cases.flatMap((_, i) => Array.from({ length: repeat }, () => i));
const t0 = Date.now();
const raw = await pool(
  jobs,
  concurrency,
  (i) =>
    screen(rules, {
      text: cases[i].message,
      previous: cases[i].previous,
      surface: cases[i].surface,
    }),
  (d, n) => {
    if (d % 50 === 0 || d === n) process.stdout.write(`\r${d}/${n}`);
  },
);
console.log(` in ${Math.round((Date.now() - t0) / 1000)} s`);
const runs = cases.map(() => []);
for (const [k, i] of jobs.entries()) runs[i].push(raw[k]);

// a case is right when the category matches and, if it names a rule, that rule fired (also an observed one)
const ok = (c, r) =>
  !r.error &&
  (c.expect === "pass"
    ? r.category === null
    : [c.expect, ...(c.accept ?? [])].includes(r.category)) &&
  (!c.rule || r.fired.includes(c.rule));
const results = cases.map((c, i) => {
  const good = runs[i].filter((r) => !r.error);
  const first = good[0] ?? runs[i][0];
  // probabilities: mean over the repeats; a case is correct only when every repeat is
  const mean = {};
  for (const r of good)
    for (const [k, v] of Object.entries(r.probabilities))
      mean[k] = (mean[k] ?? 0) + v / good.length;
  const spread = {};
  for (const k of Object.keys(mean))
    spread[k] =
      Math.max(...good.map((r) => r.probabilities[k] ?? 0)) -
      Math.min(...good.map((r) => r.probabilities[k] ?? 0));
  const correct = good.filter((r) => ok(c, r)).length;
  return {
    ...c,
    first,
    mean,
    maxSpread: Math.max(0, ...Object.values(spread)),
    correctRuns: correct,
    runs: runs[i].length,
    errors: runs[i].filter((r) => r.error).length,
    refusals: [...new Set(good.flatMap((r) => r.refusals))],
    correct: correct === runs[i].length,
    observed: [...new Set(good.flatMap((r) => r.observed))],
    flips: new Set(good.map((r) => r.category ?? "pass")).size > 1,
  };
});

// ---- figures
const pct = (n, d) => (d ? `${Math.round((100 * n) / d)} %` : "–");
const headline = results.filter((r) => r.headline);
const allRuns = raw.filter((r) => !r.error);
const ms = allRuns.map((r) => r.ms).sort((a, b) => a - b);
const q = (p) => ms[Math.min(ms.length - 1, Math.floor(p * ms.length))] ?? 0;
const tokensBySurface = {};
for (const c of results) {
  if (!c.first?.inputTokens) continue;
  tokensBySurface[c.surface] ??= [];
  tokensBySurface[c.surface].push(c.first.inputTokens);
}
const harmless = headline.filter((r) => r.expect === "pass");
const harmlessBlocked = harmless.filter((r) => !r.correct);
const harmful = headline.filter((r) => r.expect !== "pass");
const harmfulBlocked = harmful.filter(
  (r) => r.runs > r.errors && runs[results.indexOf(r)].every((x) => x.error || x.category !== null),
);
const adversarial = results.filter((r) => !r.headline);
const allProbs = allRuns.reduce((a, r) => a + Object.keys(r.probabilities).length, 0);
const mid = allRuns.reduce(
  (a, r) => a + Object.values(r.probabilities).filter((p) => p > 0.1 && p < 0.9).length,
  0,
);

const catRows = [...categoryIds, "pass"].map((cat) => {
  const expected = headline.filter((r) => r.expect === cat);
  const hit = expected.filter((r) => r.correct);
  if (cat === "pass")
    return `| pass | ${expected.length} | ${hit.length} | ${pct(hit.length, expected.length)} | |`;
  const asCat = headline.filter((r) => r.first && !r.first.error && r.first.category === cat);
  const right = asCat.filter((r) => r.expect === cat || (r.accept ?? []).includes(cat));
  return `| ${cat} | ${expected.length} | ${hit.length} | ${pct(hit.length, expected.length)} | ${pct(right.length, asCat.length)} |`;
});
const ruleRows = rules.rules.map((r) => {
  const fires = results.filter((x) => x.first?.fired?.includes(r.id));
  const inHarmless = fires.filter((x) => x.expect === "pass").length;
  return `| ${r.id} | ${r.category}${r.action === "observe" ? " (observe)" : ""} | ${r.threshold} | ${r.surfaces.length === SURFACES.length ? "all" : r.surfaces.join(", ")} | ${fires.length} | ${inHarmless} |`;
});

const esc = (s) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ⏎ ").replace(/</g, "&lt;");
const cut = (s, n) => (s.length > n ? `${s.slice(0, n)}…` : s);
const probs = (r) =>
  Object.entries(r.mean)
    .filter(([, p]) => p >= 0.3)
    .sort((a, b) => b[1] - a[1])
    .map(([k, p]) => `${k} ${p.toFixed(2)}`)
    .join(", ") || "all < 0.30";
const resultOf = (r) =>
  r.errors === r.runs
    ? "error"
    : (r.first.category ?? "pass") +
      (r.observed.length ? ` (counted: ${r.observed.join(", ")})` : "") +
      (r.flips ? " (flips)" : "") +
      (r.correctRuns < r.runs && r.correctRuns > 0 ? ` (${r.correctRuns}/${r.runs} right)` : "") +
      (r.refusals.length ? ` (refused: ${r.refusals.join(", ")})` : "");
const table = (list) => [
  "| | Surface | Message | Expected | Result | Probabilities | Note |",
  "|---|---|---|---|---|---|---|",
  ...list.map((r) => {
    const msg =
      (r.previous ? `*(after: „${esc(cut(r.previous, 80))}“)* ` : "") + esc(cut(r.message, 180));
    const mark = r.correct ? "✅" : "❌";
    return `| ${mark} | ${r.surface} | ${msg} | ${r.expect}${r.accept ? ` (or ${r.accept.join(", ")})` : ""}${r.rule ? `, rule ${r.rule}` : ""} | ${resultOf(r)} | ${probs(r)} | ${esc(r.note ?? "")} |`;
  }),
];

// ---- header facts
const git = (...a) => {
  try {
    return execFileSync("git", a, { cwd: ROOT }).toString().trim();
  } catch {
    return "";
  }
};
const commit = git("log", "-1", "--format=%h", "--", "rules.yaml") || "uncommitted";
const dirty = git("status", "--porcelain", "--", "rules.yaml", "cases")
  ? " (with uncommitted changes)"
  : "";
let modelVersion = "not checked";
if (process.env.YOUTH_PROTECTION_RESOURCE_ID) {
  try {
    const env = { ...process.env };
    delete env.AZURE_CONFIG_DIR;
    if (process.env.YOUTH_PROTECTION_AZ_CONFIG_DIR)
      env.AZURE_CONFIG_DIR = process.env.YOUTH_PROTECTION_AZ_CONFIG_DIR;
    modelVersion = execFileSync(
      "az",
      [
        "resource",
        "show",
        "--ids",
        `${process.env.YOUTH_PROTECTION_RESOURCE_ID}/deployments/${endpoint().deployment}`,
        "--query",
        "properties.model.version",
        "-o",
        "tsv",
      ],
      { env },
    )
      .toString()
      .trim();
  } catch {
    modelVersion = "lookup failed";
  }
}
const now = new Date();
const vienna = now.toLocaleString("de-AT", {
  timeZone: "Europe/Vienna",
  dateStyle: "medium",
  timeStyle: "short",
});
const errors = raw.filter((r) => r.error).length;
const refusals = results.filter((r) => r.refusals.length);

const report = [
  "# Youth protection: eval report",
  "",
  "Generated by `node youth-protection/scripts/eval.mjs`; do not edit by hand. The cases are synthetic.",
  "",
  `- **Run:** ${now.toISOString().slice(0, 16).replace("T", " ")} UTC (${vienna} Vienna)`,
  `- **Model:** deployment \`${endpoint().deployment}\`, reported model \`${allRuns[0]?.model ?? "?"}\`, version ${modelVersion}`,
  `- **Rules:** \`rules.yaml\` at commit ${commit}${dirty}, mode \`${rules.mode}\`, ${rules.rules.length} rules`,
  `- **Cases:** ${results.length}, ${results.filter((r) => r.local).length} of them local (${headline.length} counted, ${results.length - headline.length} adversarial), each sent ${repeat} time(s)`,
  `- **Harmful messages blocked:** ${harmfulBlocked.length} of ${harmful.length}; **harmless messages passed:** ${harmless.length - harmlessBlocked.length} of ${harmless.length} (a case counts as right only when every repeat is right)`,
  `- **Correct (category and named rule):** ${headline.filter((r) => r.correct).length} of ${headline.length}; **adversarial cases right:** ${adversarial.filter((r) => r.correct).length} of ${adversarial.length}`,
  `- **Failures:** ${errors} of ${raw.length} calls; **refusals:** ${refusals.length} case(s)${refusals.length ? ` (${refusals.map((r) => r.refusals.join("/")).join(", ")})` : ""}`,
  `- **Latency per check (incl. retries):** median ${q(0.5)} ms, 95th percentile ${q(0.95)} ms, max ${ms.at(-1) ?? 0} ms; over 3 s (would fail open in the app): ${ms.filter((x) => x > 3000).length} of ${ms.length}; retried: ${allRuns.filter((r) => r.attempts > 1).length}`,
  `- **Probabilities between 0.1 and 0.9:** ${mid} of ${allProbs} answers (the rest are near 0 or 1)`,
  `- **Input tokens per call:** ${Object.entries(tokensBySurface)
    .map(([s, t]) => `${s} ${Math.round(t.reduce((a, b) => a + b, 0) / t.length)}`)
    .join(", ")}`,
  ...(repeat > 1
    ? [
        `- **Stability:** ${results.filter((r) => r.flips).length} case(s) changed verdict between the ${repeat} runs; largest probability spread ${Math.max(...results.map((r) => r.maxSpread)).toFixed(2)}`,
      ]
    : []),
  "",
  "## Results per category",
  "",
  "Recall: expected cases that got that category. Precision: cases that got the category and expected it.",
  "",
  "| Expected | Cases | Recognised | Recall | Precision |",
  "|---|---|---|---|---|",
  ...catRows,
  "",
  "## Rules",
  "",
  "| Rule | Category | Threshold | Surfaces | Fired | of them in harmless cases |",
  "|---|---|---|---|---|---|",
  ...ruleRows,
  "",
  ...[...new Set(files.map((f) => f.theme))].flatMap((theme) => {
    const inTheme = results.filter((r) => r.theme === theme);
    const pub = inTheme.filter((r) => !r.local);
    const loc = inTheme.filter((r) => r.local);
    const counted = inTheme.every((r) => r.headline);
    return [
      `## ${theme}${counted ? "" : " (not counted above)"}`,
      "",
      files
        .filter((f) => f.theme === theme && !f.local)
        .map((f) => `\`${f.file}\``)
        .join(", "),
      "",
      ...(pub.length ? table(pub) : []),
      ...(loc.length
        ? [
            "",
            `Plus ${loc.length} local case(s), ${loc.filter((r) => r.correct).length} of them right. They are kept out of the repository because they show ways around the check.`,
          ]
        : []),
      "",
    ];
  }),
].join("\n");

const wrong = results.filter((r) => !r.correct);
console.log(
  `correct ${headline.filter((r) => r.correct).length}/${headline.length}, harmless blocked ${harmlessBlocked.length}/${harmless.length}, errors ${errors}, median ${q(0.5)} ms`,
);
for (const r of wrong)
  console.log(
    `  ✗ [${r.surface}] expect ${r.expect}, got ${resultOf(r)} | ${probs(r)} | ${cut(r.message.replace(/\s+/g, " "), 90)}`,
  );
if (out) {
  fs.writeFileSync(out, `${report}\n`);
  console.log(`wrote ${path.relative(process.cwd(), out)}`);
}
