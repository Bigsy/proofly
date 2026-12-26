import { expect, it } from "vitest";
import { findMatches, replaceMatches } from "../lib/note-find.js";
import { createMockProofreader } from "./helpers/mock-proofreader.js";
import {
  $, docCards, execCommands, loadPage, settle, tick, typeInEditor,
} from "./helpers/page.js";

function fill(id, value) {
  $(id).value = value;
  $(id).dispatchEvent(new Event("input", { bubbles: true }));
}

function key(el, value, options = {}) {
  const event = new KeyboardEvent("keydown", { key: value, bubbles: true, cancelable: true, ...options });
  el.dispatchEvent(event);
  return event;
}

it("matches literal text at UTF-16 offsets without expanding replacement patterns", () => {
  const text = "😀 İ.* and İ.*";
  const matches = findMatches(text, ".*");
  expect(matches).toEqual([{ start: 4, end: 6 }, { start: 12, end: 14 }]);
  expect(replaceMatches(text, matches, "$&")).toBe("😀 İ$& and İ$&");
  expect(findMatches("😀 İ A a", "a").map((m) => m.start)).toEqual([5, 7]);
  expect(findMatches("aaaaa", "aa")).toHaveLength(2);
  expect(findMatches("abc", "")).toEqual([]);
  expect(findMatches("$()[]{}+?^|\\", "$()[]{}+?^|\\")).toHaveLength(1);
});

it("opens from a selection, wraps through matches, and respects case without saving", async () => {
  const mock = createMockProofreader();
  await loadPage({ text: "cat Cat cat", mock });
  const editor = $("editor");
  editor.setSelectionRange(4, 7);
  expect(key(editor, "f", { metaKey: true }).defaultPrevented).toBe(true);
  expect($("findText").value).toBe("Cat");
  expect(document.activeElement).toBe($("findText"));
  expect($("findCount").textContent).toBe("2 of 3");
  key($("findText"), "Enter");
  expect(editor.selectionStart).toBe(8);
  $("findNext").click();
  expect(editor.selectionStart).toBe(0);
  key($("findText"), "Enter", { shiftKey: true });
  expect(editor.selectionStart).toBe(8);
  $("findCase").click();
  expect($("findCount").textContent).toBe("1 of 1");
  expect($("findHighlights").querySelector("mark.current").textContent).toBe("Cat");
  key($("findText"), "Escape");
  expect(document.activeElement).toBe(editor);
  expect($("findBar").hidden).toBe(true);
  expect($("findHighlights").textContent).toBe("");
  await tick(1500);
  expect(await chrome.storage.local.get("noteIndex")).toEqual({});
  expect(mock.ledger.instances).toHaveLength(1);
});

it("replaces a single match and selects the next original occurrence", async () => {
  await loadPage({ text: "cat cat cat", mock: createMockProofreader() });
  $("findBtn").click();
  fill("findText", "cat");
  $("findNext").click();
  fill("replaceText", "cats");
  key($("replaceText"), "Enter");
  expect($("editor").value).toBe("cat cats cat");
  expect($("editor").selectionStart).toBe(9);
  fill("replaceText", "");
  $("replaceOne").click();
  expect($("editor").value).toBe("cat cats ");
  $("undoBtn").click();
  expect($("editor").value).toBe("cat cats cat");
  expect($("findCount").textContent).toContain("of 3");
  await settle();
});

it("replaces all in one native edit, proofreads once, autosaves and supports Undo", async () => {
  const mock = createMockProofreader();
  await loadPage({ text: "Hello, hello!", mock });
  $("findBtn").click();
  fill("findText", "hello");
  fill("replaceText", "$1");
  $("replaceAll").click();
  await tick(1100);
  expect($("editor").value).toBe("$1, $1!");
  expect(execCommands()).toEqual([["insertText", "$1, $1!"]]);
  expect(mock.ledger.instances).toHaveLength(2);
  expect($("findCount").textContent).toBe("No matches");
  expect($("replaceAll").disabled).toBe(true);
  expect((await chrome.storage.local.get("noteIndex")).noteIndex[0].title).toBe("$1, $1!");
  $("toastUndo").click();
  await tick(1100);
  expect($("editor").value).toBe("Hello, hello!");
  expect((await chrome.storage.local.get("noteIndex")).noteIndex[0].title).toBe("Hello, hello!");
});

it("rechecks edits, disables stale actions, and clears the bar when switching notes", async () => {
  await loadPage({ mock: createMockProofreader(), notes: [{ id: "a", body: "a" }, { id: "b", body: "b" }] });
  docCards()[0].click();
  await settle();
  $("findBtn").click();
  fill("findText", "xyz");
  expect($("replaceOne").disabled).toBe(true);
  typeInEditor("xyz");
  expect($("replaceOne").disabled).toBe(false);
  fill("replaceText", "hello");
  $("editor").value = "changed externally";
  $("replaceOne").click();
  expect($("editor").value).toBe("changed externally");
  $("backBtn").click();
  await settle();
  expect(key($("docSearch"), "f", { ctrlKey: true }).defaultPrevented).toBe(false);
  docCards()[1].click();
  await settle();
  expect($("findBar").hidden).toBe(true);
  expect($("replaceText").value).toBe("");
  expect($("findText").value).toBe("");
});
