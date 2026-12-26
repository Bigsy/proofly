import { displaySpan } from "./corrections.js";
import { applyCorrections, isEligible } from "./dictionary.js";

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

// Two browsers can independently save the two halves of a cycle. Check
// both exact chains and overlapping phrases on the combined rule list.
export function replacementCycles(rules) {
  const next = new Map();
  for (const rule of rules) {
    if (validReplacement(rule?.find, rule?.suggest)) next.set(rule.find, rule.suggest);
  }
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
  markPhraseCycles(next, cycles);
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

// Don't expand "Acme" within the already preferred "Acme Inc.". The loop
// check and live matching must agree on which spans are actually editable.
function* editableOccurrences(text, find, targets) {
  let target = 0;
  for (const span of occurrences(text, find)) {
    while (target < targets.length && targets[target].end < span.end) target++;
    if (targets[target]?.start <= span.start) continue;
    yield span;
  }
}

// Any context preceding the reversing edit must be unchanged and end
// at a whole-term boundary. This includes the empty prefix.
function* possibleStarts(from, to) {
  yield 0;
  for (let i = 1; i < from.length && from[i - 1] === to[i - 1]; i++) {
    if (!WORD_END.test(from.slice(Math.max(0, i - 2), i))) yield i;
  }
}

// Try the actual single and Apply-all edits on the phrase, following exact
// chains such as email → eml → e-mail. Never rescan arbitrary generated text.
function reversePath(source, text, start, term, next) {
  const path = new Set();
  while (next.has(term) && !path.has(term) && term !== source) {
    const correction = next.get(term);
    const spans = [...editableOccurrences(text, term, [...occurrences(text, correction)])];
    if (!spans.some((span) => span.start === start)) return null;
    path.add(term);
    const single = text.slice(0, start) + correction + text.slice(start + term.length);
    if (single === source) return path;
    if (spans.length > 1) {
      const edits = spans.map((span) => ({ startIndex: span.start, endIndex: span.end, correction }));
      if (applyCorrections(text, edits) === source) return path;
    }
    text = single;
    if (next.has(text)) {
      term = text;
      start = 0;
    } else {
      term = correction;
    }
  }
  return null;
}

function markPhraseCycles(next, cycles) {
  // Index suffixes so "work email → work e-mail" can meet "e-mail address
  // → email address" on the shared word. Also index each full term (the
  // common case of a shorter rule entirely inside the preferred phrase).
  const prefixes = new Map();
  const lengths = new Set();
  for (const [from, to] of next) {
    for (const start of possibleStarts(from, to)) {
      const suffix = from.slice(start);
      if (!prefixes.has(suffix)) prefixes.set(suffix, []);
      prefixes.get(suffix).push(from.slice(0, start));
      lengths.add(suffix.length);
    }
  }

  for (const [from, to] of next) {
    for (const start of possibleStarts(to, from)) {
      for (const length of lengths) {
        const end = start + length;
        if (length >= to.length || end > to.length) continue;
        const term = to.slice(start, end);
        const contexts = prefixes.get(term);
        if (!contexts || !wholeTerm(to, start, end)) continue;
        for (const prefix of contexts) {
          if (start && prefix) continue;
          const path = reversePath(prefix + from, prefix + to, start, prefix + term, next);
          if (!path) continue;
          cycles.add(from);
          for (const source of path) cycles.add(source);
        }
      }
    }
  }
}

// The preferred form may itself be unknown to Harper. Protect its exact
// occurrences from spelling and capitalisation fixes without adding the
// individual words of a phrase to the user's dictionary.
export function withReplacements(text, corrections, rules, paused = replacementCycles(rules)) {
  if (!rules.length) return corrections;
  const matches = [];
  const byTarget = new Map();
  for (const { find, suggest } of rules) {
    if (paused.has(find) || !validReplacement(find, suggest)) continue;
    if (!byTarget.has(suggest)) byTarget.set(suggest, [...occurrences(text, suggest)]);
    for (const { start, end } of editableOccurrences(text, find, byTarget.get(suggest))) {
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
