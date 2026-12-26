// Highlight changed words using the longest common subsequence. Keep both
// texts exact, including whitespace. For long documents skip the quadratic
// comparison and show the two originals without inline marks.
export function renderRewriteDiff(before, after, original, replacement) {
  const tokenize = (text) => text.match(/[\p{L}\p{M}\p{N}]+|\s+|./gu) ?? [];
  const a = tokenize(original);
  const b = tokenize(replacement);
  if ((a.length + 1) * (b.length + 1) > 250_000 || !a.length || !b.length) {
    before.textContent = original;
    after.textContent = replacement;
    return;
  }
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j] ? 1 + common[i + 1][j + 1]
        : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  before.replaceChildren();
  after.replaceChildren();
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      before.append(a[i++]);
      after.append(b[j++]);
    } else if (j === b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) {
      const deletion = document.createElement("del");
      deletion.textContent = a[i++];
      before.append(deletion);
    } else {
      const insertion = document.createElement("ins");
      insertion.textContent = b[j++];
      after.append(insertion);
    }
  }
}
