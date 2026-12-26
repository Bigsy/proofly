import { findMatches, replaceMatches } from "../lib/note-find.js";

const MAX_VISIBLE_MATCHES = 1000;

export function initFindReplace({ els, replaceEditorText, showUndoToast, hidePopup }) {
  const { editor, query, replacement, bar, backdrop, highlights } = els;
  let matches = [];
  let active = -1;
  let snapshot = "";
  let replacing = false;

  function syncScroll() {
    backdrop.scrollTop = editor.scrollTop;
    backdrop.scrollLeft = editor.scrollLeft;
  }

  // Keep the find highlights separate from Harper's asynchronous underlines.
  // A one-character query in a large note shouldn't create a DOM node per hit.
  function draw() {
    const fragment = document.createDocumentFragment();
    const visible = matches.length > MAX_VISIBLE_MATCHES ? [matches[active]] : matches;
    let cursor = 0;
    for (const { start, end } of visible) {
      const mark = document.createElement("mark");
      mark.textContent = snapshot.slice(start, end);
      fragment.append(snapshot.slice(cursor, start), mark);
      cursor = end;
    }
    if (matches.length) fragment.append(snapshot.slice(cursor));
    highlights.replaceChildren(fragment);
    syncScroll();
  }

  function select(index, reveal) {
    active = index;
    const match = matches[active];
    els.count.textContent = !query.value ? "" : match ? `${active + 1} of ${matches.length}` : "No matches";
    els.prev.disabled = els.next.disabled = matches.length < 2;
    els.one.disabled = els.all.disabled = !match;
    if (!match) return;
    if (matches.length > MAX_VISIBLE_MATCHES) draw();
    const mark = highlights.children[matches.length > MAX_VISIBLE_MATCHES ? 0 : active];
    highlights.querySelector(".current")?.classList.remove("current");
    mark.classList.add("current");
    if (!reveal) return;
    editor.setSelectionRange(match.start, match.end);
    if (mark.offsetTop < editor.scrollTop
      || mark.offsetTop + mark.offsetHeight > editor.scrollTop + editor.clientHeight) {
      editor.scrollTop = Math.max(0, mark.offsetTop - editor.clientHeight / 2);
    }
    syncScroll();
  }

  function refresh(from = 0, reveal = true) {
    snapshot = editor.value;
    matches = findMatches(snapshot, query.value, els.matchCase.getAttribute("aria-pressed") === "true");
    const index = matches.findIndex((match) => match.start >= from);
    if (matches.length <= MAX_VISIBLE_MATCHES) draw();
    select(matches.length ? Math.max(0, index) : -1, reveal);
  }

  function step(direction) {
    if (snapshot !== editor.value) return refresh();
    if (matches.length) select((active + direction + matches.length) % matches.length, true);
  }

  function replace(all) {
    if (snapshot !== editor.value) return refresh();
    const match = matches[active];
    if (!match) return;
    const input = replacement.value;
    const edits = all ? matches : [match];
    const text = replaceMatches(snapshot, edits, input);
    if (text === snapshot) return step(1);
    // The existing editor write fires input, schedules autosave, and handles
    // native Undo and Harper. Refresh once, after it has restored the caret.
    replacing = true;
    try {
      replaceEditorText(text);
    } finally {
      replacing = false;
    }
    const from = all ? 0 : match.start + input.length;
    replacement.focus();
    refresh(from);
    if (!matches.length) editor.setSelectionRange(from, from);
    if (all) showUndoToast(`Replaced ${edits.length} ${edits.length === 1 ? "match" : "matches"}`);
  }

  function open() {
    if (!bar.hidden) {
      query.focus();
      query.select();
      return;
    }
    hidePopup();
    const selected = editor.value.slice(editor.selectionStart, editor.selectionEnd);
    if (selected && !/[\r\n]/.test(selected)) query.value = selected;
    bar.hidden = backdrop.hidden = false;
    els.toggle.setAttribute("aria-expanded", "true");
    query.focus();
    query.select();
    refresh(editor.selectionStart);
  }

  function reset() {
    bar.hidden = backdrop.hidden = true;
    els.toggle.setAttribute("aria-expanded", "false");
    query.value = replacement.value = snapshot = "";
    matches = [];
    active = -1;
    highlights.replaceChildren();
  }

  function close() {
    reset();
    editor.focus();
  }

  els.toggle.addEventListener("click", () => bar.hidden ? open() : close());
  els.close.addEventListener("click", close);
  els.next.addEventListener("click", () => step(1));
  els.prev.addEventListener("click", () => step(-1));
  els.one.addEventListener("click", () => replace(false));
  els.all.addEventListener("click", () => replace(true));
  els.matchCase.addEventListener("click", () => {
    const on = els.matchCase.getAttribute("aria-pressed") === "true";
    els.matchCase.setAttribute("aria-pressed", String(!on));
    refresh();
  });
  query.addEventListener("input", () => refresh());
  editor.addEventListener("input", () => {
    if (!bar.hidden && !replacing) refresh(editor.selectionStart, false);
  });
  editor.addEventListener("scroll", syncScroll);
  document.addEventListener("keydown", (event) => {
    if (els.view.hidden || !els.view.isConnected || event.isComposing || event.defaultPrevented
      || document.querySelector("dialog[open]")) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f" && !event.shiftKey) {
      event.preventDefault();
      open();
    } else if (!bar.hidden && event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (!bar.hidden && event.key === "Enter" && (event.target === query || event.target === replacement)) {
      event.preventDefault();
      if (event.target === replacement) replace(false);
      else step(event.shiftKey ? -1 : 1);
    }
  });
  return { reset };
}
