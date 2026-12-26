// Textarea selection and the overlay both use UTF-16 offsets. Escape the
// query before Unicode case folding so punctuation is always literal.
export function findMatches(text, query, matchCase = false) {
  if (!query) return [];
  const literal = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(literal, matchCase ? "gu" : "giu");
  return Array.from(text.matchAll(pattern), (match) => ({
    start: match.index, end: match.index + match[0].length,
  }));
}

// Build a single edit from the original matches. Replacement strings like
// "$&" are plain text and newly inserted text is never searched in this pass.
export function replaceMatches(text, matches, replacement) {
  const parts = [];
  let cursor = 0;
  for (const { start, end } of matches) {
    parts.push(text.slice(cursor, start), replacement);
    cursor = end;
  }
  parts.push(text.slice(cursor));
  return parts.join("");
}
