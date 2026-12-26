// One marked edit gives us a target range and an independent clean control.
// Keep the text in each key so changes to the corpus can't silently reuse
// the score from a different sentence.
export function expandPair(pair) {
  const match = /^([^{}]*)\{([^{}|]*)\|([^{}|]*)\}([^{}]*)$/u.exec(pair);
  if (!match || match[2] === match[3]) throw new Error(`Invalid benchmark pair: ${pair}`);
  const [, before, error, correct, after] = match;
  return {
    input: before + error + after,
    target: before + correct + after,
    start: before.length,
    end: before.length + error.length,
  };
}

const scores = ["missed", "flagged", "alternative", "primary"];
const actionable = (issue) => typeof issue.correction === "string";

export function scorePair({ input, target, start, end }, issues, control) {
  let rank = 0;
  for (const issue of issues.filter(actionable)) {
    const { startIndex: from, endIndex: to } = issue;
    const correct = (value) => input.slice(0, from) + value + input.slice(to) === target;
    if (correct(issue.correction)) rank = 3;
    else if (issue.suggestions?.some((option) => correct(option.replacement))) rank = Math.max(rank, 2);
    else if ((from === to || start === end) ? from <= end && to >= start : from < end && to > start) {
      rank = Math.max(rank, 1);
    }
  }
  return { result: scores[rank], falsePositives: control.filter(actionable).length };
}

export function compareScores(previous, current) {
  const improvements = [];
  const regressions = [];
  const added = [];
  const removed = Object.keys(previous).filter((key) => !Object.hasOwn(current, key));
  for (const [key, score] of Object.entries(current)) {
    const old = previous[key];
    if (!old) {
      added.push(key);
      continue;
    }
    const delta = scores.indexOf(score.result) - scores.indexOf(old.result);
    if (delta) {
      (delta > 0 ? improvements : regressions).push(`${key} (${old.result} → ${score.result})`);
    }
    if (old.falsePositives !== score.falsePositives) {
      (old.falsePositives > score.falsePositives ? improvements : regressions)
        .push(`${key} (clean edits ${old.falsePositives} → ${score.falsePositives})`);
    }
  }
  return { improvements, regressions, added, removed };
}
