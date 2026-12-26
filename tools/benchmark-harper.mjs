import { readFile, writeFile } from "node:fs/promises";
import { Dialect, LocalLinter } from "../vendor/harper/index.js";
import { binary } from "../vendor/harper/binary.js";
import { createHarperService } from "../lib/harper-service.js";
import { effectiveRuleOverrides } from "../lib/harper-rules.js";
import { compareScores, expandPair, scorePair } from "./proofreading-quality.mjs";

const baselinePath = new URL("../test/fixtures/proofreading-quality-baseline.json", import.meta.url);
const corpus = JSON.parse(await readFile(new URL("../test/fixtures/proofreading-quality.synthetic.json", import.meta.url)));
const version = JSON.parse(await readFile(new URL("../package.json", import.meta.url))).devDependencies["harper.js"];
const details = process.argv.includes("--details");
const update = process.argv.includes("--update-baseline");
const check = process.argv.includes("--check");
if (update && check) throw new Error("Cannot update the baseline in check mode.");

const dialects = { american: Dialect.American, british: Dialect.British };
const service = createHarperService({
  createLinter: (name) => new LocalLinter({ binary, dialect: dialects[name] }),
  switchDialect: (worker, name) => worker.setDialect(dialects[name]),
});
let requestId = 0;
let configurationRevision = 0;
async function lint(text, dialect) {
  const result = await service.handle({
    type: "harper:lint", dialect, text, configurationRevision, requestId: ++requestId,
  });
  if (result.type !== "harper:result") throw new Error(result.error?.message || result.type);
  return result.corrections;
}

function summarize(rows) {
  return {
    pairs: rows.length,
    detected: rows.filter((s) => s.result !== "missed").length,
    primary: rows.filter((s) => s.result === "primary").length,
    alternative: rows.filter((s) => s.result === "alternative").length,
    missed: rows.filter((s) => s.result === "missed").length,
    flaggedOnly: rows.filter((s) => s.result === "flagged").length,
    cleanFlagged: rows.filter((s) => s.falsePositives > 0).length,
    cleanEdits: rows.reduce((n, s) => n + s.falsePositives, 0),
  };
}

const scores = {};
const report = {};
try {
  for (const { name, dialect, pairs } of corpus.groups) {
    if (!Object.hasOwn(dialects, dialect)) throw new Error(`Unknown dialect ${dialect}`);
    const result = await service.handle({
      type: "harper:configure", dialect, words: [], ruleOverrides: effectiveRuleOverrides(),
      configurationRevision: ++configurationRevision,
    });
    if (result.type !== "harper:configured") throw new Error(result.error?.message || result.type);
    const rows = [];
    for (const pair of pairs) {
      const key = `${dialect} | ${pair}`;
      if (Object.hasOwn(scores, key)) throw new Error(`Duplicate sample: ${key}`);
      const sample = expandPair(pair);
      const issues = await lint(sample.input, dialect);
      const control = await lint(sample.target, dialect);
      const score = scorePair(sample, issues, control);
      scores[key] = score;
      rows.push(score);
      if (details && (score.result !== "primary" || score.falsePositives)) {
        const edits = (list) => list.filter((c) => c.correction !== null)
          .map((c) => `${c.rule} → ${JSON.stringify(c.correction)}`).join(", ");
        console.log(`${key} [${score.result}] ${edits(issues)}`);
        if (score.falsePositives) console.log(`  Clean control: ${edits(control)}`);
      }
    }
    report[name] = summarize(rows);
  }
} finally {
  await service.dispose();
}

report.Total = summarize(Object.values(scores));
console.log(`Packaged Harper ${version} · ${requestId} sentences with Proofly defaults`);
console.table(report);
if (update) {
  await writeFile(baselinePath, JSON.stringify({ version, scores }, null, 2) + "\n");
  console.log("Recorded baseline. Review its diff before committing.");
} else {
  const baseline = JSON.parse(await readFile(baselinePath));
  const changes = compareScores(baseline.scores, scores);
  console.log(`Compared with Harper ${baseline.version}`);
  for (const [label, cases] of Object.entries(changes)) {
    console.log(`${label}: ${cases.length}`);
    for (const item of cases) console.log(`  ${item}`);
  }
  if (check && (changes.regressions.length || changes.removed.length)) process.exitCode = 1;
}
