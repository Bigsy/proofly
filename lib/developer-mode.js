// Developer mode produces a proofreading copy, never an editor mutation.
// A byte per UTF-16 unit keeps offsets stable even for emoji and CRLF.
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const PROMPT = /^(?:\$ |[\w.-]+@\S+[$#] |PS [^>]+> |[A-Za-z]:\\[^>]*>)/;
// Keep command detection line-oriented. Ordinary prose like "Go home" or
// "Make this clearer" should still be proofread.
const COMMANDS = [
  /^(?:npm|pnpm|yarn|bun|pip3?|cargo)\s+(?:run|test|start|exec|install|uninstall|add|build|dev|remove|upgrade|update|ci|init|publish|lint|check|fmt|--?\w+)\b/,
  /^(?:npx|docker|kubectl|curl|wget|ssh|chmod|mkdir|grep|cd|echo|sudo|apt|brew)\s+\S/,
  /^git\s+(?:add|bisect|branch|checkout|cherry-pick|clone|commit|diff|fetch|init|log|merge|pull|push|rebase|remote|reset|restore|revert|show|stash|status|switch|tag|--?\w+)\b/,
  /^go\s+(?:build|run|test|mod|get|install)\b/,
  /^(?:make|ls|pwd)(?:$|\s+-|\s+(?:test|check|clean|build|install)\b)/,
  /^(?:python3?|node|bash|sh|cat)\s+(?:[-./~]|\S+\.\w+)/,
  /^\.\/\S+\s+-/,
  /^(?:export|set)\s+\w+=/,
];

function markBlocks(text, mask) {
  let fence = null;
  let continued = false;
  for (const { 0: line, index } of text.matchAll(/[^\r\n]+/g)) {
    const match = FENCE.exec(line);
    if (fence) {
      mask.fill(1, index, index + line.length);
      if (match && match[1][0] === fence[0] && match[1].length >= fence.length
        && !match[2].trim()) fence = null;
    } else if (match && !(match[1][0] === "`" && match[2].includes("`"))) {
      continued = false;
      fence = match[1];
      mask.fill(1, index, index + line.length);
    } else {
      const trimmed = line.trimStart();
      const command = continued || PROMPT.test(trimmed) || COMMANDS.some((re) => re.test(trimmed));
      continued = command && line.endsWith("\\");
      if (command || /^\[[^\]]+\]:\s+\S/.test(trimmed)) mask.fill(1, index, index + line.length);
    }
  }
}

// Pair equal-length backtick runs, including a literal backtick inside a
// double-backtick span. An unmatched run must not hide the rest of a draft.
function markInlineCode(text, mask) {
  const runs = [];
  const previousRuns = new Map();
  for (const match of text.matchAll(/`+|(?:\r?\n[ \t]*){2,}/g)) {
    const { index, 0: token } = match;
    if (mask[index] || token[0] !== "`") {
      previousRuns.clear();
      continue;
    }
    if (text[index - 1] === "\\") continue;
    const previous = previousRuns.get(token.length);
    if (previous) previous.end = index + token.length;
    const run = { index };
    previousRuns.set(token.length, run);
    runs.push(run);
  }
  for (const { index, end } of runs) {
    if (end && !mask[index]) mask.fill(1, index, end);
  }
}

// Keep visible link text and image alt text. Match balanced parentheses in
// destinations, including escaped delimiters and optional link titles.
function markLinks(text, mask) {
  const links = /!?\[(?:\\.|[^\][\\\r\n])*\](?:\(|\[)/g;
  for (let link; (link = links.exec(text));) {
    if (mask[link.index]) continue;
    const open = links.lastIndex - 1;
    const close = text[open] === "(" ? ")" : "]";
    let depth = 1;
    let end = open + 1;
    for (; end < text.length && !/[\r\n]/.test(text[end]); end++) {
      if (text[end] === "\\") end++;
      else if (text[end] === text[open]) depth++;
      else if (text[end] === close && --depth === 0) break;
    }
    if (depth) {
      links.lastIndex = end;
      continue;
    }
    mask.fill(1, link.index, link.index + (link[0][0] === "!" ? 2 : 1));
    mask.fill(1, open - 1, end + 1);
    links.lastIndex = end + 1;
  }
}

const TOKENS = [
  /\b(?:(?:https?|ftp|file|ssh|wss?):\/\/|www\.)[^\s<>"'`]+/gi,
  /(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi,
  /\b[A-Z_][A-Z0-9_]*=(?:"[^"\r\n]*"|'[^'\r\n]*'|\S+)/g,
  /\b(?:process\.env\.|import\.meta\.env\.)\w+|\b(?:PATH|HOME|SHELL|USER|PWD|PORT|LANG|TMPDIR)\b/g,
  /(["'])(?:[a-z]:[\\/]|\\\\|(?:~|\.{1,2})?\/)[^"'\r\n]+\1/gi,
  // Unix, Windows and relative paths, including file names with common extensions.
  /(?<![\w./\\-])(?:[a-z]:[\\/]|\\\\|(?:~|\.{1,2})?\/|[\w.-]+[\\/])[^\s<>"'`|]+/gi,
  /(?<![\w.-])[\w.-]+\.(?:[cm]?[jt]sx?|py|rs|sh|md|json|ya?ml|toml|html|css|sql|xml|go|java|txt|log|env|csv|pdf|ini|conf)\b/gi,
  /\$\{[\w:.-]+\}|\$[A-Za-z_]\w*|%[A-Za-z_]\w*%/g,
];

function markTokens(text, mask) {
  for (const pattern of TOKENS) {
    for (const { 0: token, index } of text.matchAll(pattern)) {
      if (mask[index]) continue;
      let length = token.length;
      if (token[0] !== "$") {
        while (length && /[.,;:!?)\]]/.test(token[length - 1])) length--;
      }
      mask.fill(1, index, index + length);
    }
  }
  for (const { 0: word, index } of text.matchAll(/[A-Za-z_]\w*/g)) {
    // Markdown emphasis is still prose. Keep internal underscores in
    // identifiers protected, even when surrounded by emphasis markers.
    if (/^_{1,2}[A-Za-z]+_{1,2}$/.test(word)) continue;
    if (/[a-z\d][A-Z]|[A-Z]{2}[a-z]|\w_\w|^_\w/.test(word)) {
      mask.fill(1, index, index + word.length);
    }
  }
}

export function developerView(text) {
  const mask = new Uint8Array(text.length);
  markBlocks(text, mask);
  markInlineCode(text, mask);
  markLinks(text, mask);
  markTokens(text, mask);
  // An inline code span can cross a line break. Keep every line boundary.
  for (const { index } of text.matchAll(/[\r\n]/g)) mask[index] = 0;
  const parts = [];
  let start = 0;
  for (let i = mask.indexOf(1); i !== -1; i = mask.indexOf(1, start)) {
    parts.push(text.slice(start, i));
    const end = mask.indexOf(0, i);
    start = end < 0 ? text.length : end;
    parts.push(" ".repeat(start - i));
  }
  parts.push(text.slice(start));
  return {
    text: parts.join(""),
    // Reject edits spanning a masked gap, and insertions at either edge.
    allows({ startIndex: from, endIndex: to }) {
      if (from === to) return !mask[from] && !mask[from - 1];
      return !mask.subarray(from, to).includes(1);
    },
  };
}
