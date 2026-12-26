import { displaySpan } from "./corrections.js";
import { isEligible } from "./dictionary.js";

// A rule is a literal, case-sensitive term. Keep source length below half
// the in-page window overlap so a match crossing a seam fits on either side.
export const MAX_FIND = 80;
export const MAX_SUGGEST = 200;
export const CUSTOM_REPLACEMENT = "customReplacement";

export function validReplacement(find, suggest) {
  const valid = (value, limit) => typeof value === "string" && value.length > 0
    && value.length <= limit && value.trim() === value && !/[\r\n\t]/u.test(value);
  return valid(find, MAX_FIND) && valid(suggest, MAX_SUGGEST) && find !== suggest;
}

// Follow the exact preferred wording through the rule list. Two different
// browsers can independently save the two halves of a cycle, so also check
// the combined list at read time. Leave unrelated rules usable.
export function replacementCycles(rules) {
  const next = new Map(rules.map(({ find, suggest }) => [find, suggest]));
  const cycles = new Set();
  const visited = new Set();
  for (const source of next.keys()) {
    if (visited.has(source)) continue;
    const path = new Set();
    let term = source;
    while (next.has(term) && !visited.has(term)) {
      visited.add(term);
      path.add(term);
      term = next.get(term);
    }
    if (!path.has(term)) continue;
    const first = term;
    do {
      cycles.add(term);
      term = next.get(term);
    } while (term !== first);
  }
  return cycles;
}

export function parseReplacementFile(text) {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error("Choose a valid replacements JSON file."); }
  if (data?.schemaVersion !== 1 || !Array.isArray(data.replacements)
    || !data.replacements.every((rule) => validReplacement(rule?.find, rule?.suggest))) {
    throw new Error("The file contains invalid rules or an unsupported format.");
  }
  return data.replacements.map(({ find, suggest }) => ({ find, suggest }));
}

export function serializeReplacements(rules) {
  return JSON.stringify({
    schemaVersion: 1, replacements: rules.map(({ find, suggest }) => ({ find, suggest })),
  }, null, 2);
}

const WORD_END = /[\p{L}\p{M}\p{N}\p{Pc}]$/u;
const WORD_START = /^[\p{L}\p{M}\p{N}\p{Pc}]/u;

function wholeTerm(text, start, end) {
  return !WORD_END.test(text.slice(Math.max(0, start - 2), start))
    && !WORD_START.test(text.slice(end, end + 2));
}

function* occurrences(text, term) {
  for (let start = text.indexOf(term); start !== -1; start = text.indexOf(term, start + 1)) {
    const end = start + term.length;
    if (wholeTerm(text, start, end)) yield { start, end };
  }
}

// The preferred form may itself be unknown to Harper. Protect its exact
// occurrences from spelling and capitalisation fixes without adding the
// individual words of a phrase to the user's dictionary.
export function withReplacements(text, corrections, rules) {
  if (!rules.length) return corrections;
  const paused = replacementCycles(rules);
  const matches = [];
  const byTarget = new Map();
  for (const { find, suggest } of rules) {
    if (paused.has(find) || !validReplacement(find, suggest)) continue;
    if (!byTarget.has(suggest)) byTarget.set(suggest, [...occurrences(text, suggest)]);
    const targets = byTarget.get(suggest);
    let target = 0;
    for (const { start, end } of occurrences(text, find)) {
      // Don't expand "Acme" within the already preferred "Acme Inc.".
      while (target < targets.length && targets[target].end < end) target++;
      if (targets[target]?.start <= start) continue;
      matches.push({
        startIndex: start, endIndex: end, correction: suggest,
        suggestions: [{ replacement: suggest }],
        source: CUSTOM_REPLACEMENT, types: [CUSTOM_REPLACEMENT],
        explanation: "Your preferred wording in Settings → Proofreading.",
      });
    }
  }
  // Harper returns lints in start order. Walk the preferred spans once.
  const preferred = [...byTarget.values()].flat().sort((a, b) => a.start - b.start);
  let i = 0;
  let protectedEnd = -1;
  const kept = preferred.length ? corrections.filter((c) => {
    while (i < preferred.length && preferred[i].start <= c.startIndex) {
      protectedEnd = Math.max(protectedEnd, preferred[i++].end);
    }
    return c.endIndex > protectedEnd || c.startIndex === c.endIndex
      || !(isEligible(text, c) || c.types?.includes("capitalization"));
  }) : corrections;
  return matches.length ? matches.concat(kept) : kept;
}

// Resolve after window mapping and Developer mode filtering, so an invalid
// match can't hide a valid Harper fix. Earliest match wins, longest on ties.
export function prioritizeReplacements(text, raw) {
  const custom = raw.filter((c) => c.source === CUSTOM_REPLACEMENT);
  if (!custom.length) return raw;
  custom.sort((a, b) => a.startIndex - b.startIndex || b.endIndex - a.endIndex);
  const chosen = [];
  for (const c of custom) {
    if (c.startIndex < (chosen.at(-1)?.endIndex ?? 0)) continue;
    if (wholeTerm(text, c.startIndex, c.endIndex)) chosen.push(c);
  }
  const byStart = (a, b) => a.startIndex - b.startIndex;
  const kept = raw.filter((c) => {
    if (c.source === CUSTOM_REPLACEMENT) return false;
    // Insertions can be displayed on an adjacent word. Avoid two actions
    // competing for that same underline.
    const span = displaySpan(text, c);
    if (!span) return true;
    let lo = 0;
    let hi = chosen.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (chosen[mid].endIndex <= span.start) lo = mid + 1;
      else hi = mid;
    }
    return !chosen[lo] || chosen[lo].startIndex >= span.end;
  });
  return [...kept, ...chosen].sort(byStart);
}
