import { expect, it, vi } from "vitest";
import { initNotesRouter } from "../ui/notes-router.js";

function makeRouter(store, extras = {}) {
  document.body.innerHTML = `
    <textarea id="editor"></textarea>
    <section id="library"></section>
    <section id="editorView"></section>
    <button id="back"></button>`;
  return initNotesRouter({
    els: {
      editor: document.querySelector("#editor"),
      library: document.querySelector("#library"),
      editorView: document.querySelector("#editorView"),
      backBtn: document.querySelector("#back"),
    },
    store,
    onResetResults: vi.fn(),
    onDocOpened: vi.fn(),
    updateCharCount: vi.fn(),
    renderList: vi.fn(),
    ...extras,
  });
}

it("keeps a dirty editor open when saving fails", async () => {
  const saveNote = vi.fn(async () => { throw new Error("quota"); });
  const store = {
    saveNote,
    getNote: vi.fn(async () => null),
    listIndex: vi.fn(async () => []),
    newId: () => "new",
  };
  const onSaveError = vi.fn();
  const router = makeRouter(store, { onSaveError });
  router.startNewDoc();
  document.querySelector("#editor").value = "unsaved";

  expect(await router.flushSave()).toBe(false);
  expect(router.getOpenNote()).toMatchObject({ id: "new", persisted: false });
  expect(onSaveError).toHaveBeenCalledOnce();
  expect(await router.navigate(router.renderLibrary)).toBe(false);
  expect(document.querySelector("#editor").value).toBe("unsaved");
  expect(document.querySelector("#library").hidden).toBe(true);
});

it("does not apply a late reload to a different note", async () => {
  let resolve;
  let reads = 0;
  const store = {
    saveNote: vi.fn(),
    getNote: vi.fn((id) => {
      reads += 1;
      if (id === "a" && reads === 1) return Promise.resolve({ id: "a", body: "A", createdAt: 1 });
      return new Promise((done) => { resolve = done; });
    }),
    listIndex: vi.fn(async () => []),
    newId: () => "new",
  };
  const router = makeRouter(store);
  await router.openNote("a");
  const pending = router.reloadOpenNote("a");
  router.startNewDoc();
  resolve({ id: "a", body: "stale A", createdAt: 1 });
  await pending;
  expect(router.getOpenNote()).toMatchObject({ id: "new" });
  expect(document.querySelector("#editor").value).toBe("");
});

it("flushes an edit made while navigation save is pending", async () => {
  let release;
  const writes = [];
  const store = {
    saveNote: vi.fn(async (note) => {
      writes.push(note.body);
      if (writes.length === 1) await new Promise((done) => { release = done; });
    }),
    getNote: vi.fn(async () => null),
    listIndex: vi.fn(async () => []),
    newId: () => "new",
  };
  const router = makeRouter(store);
  router.startNewDoc();
  const editor = document.querySelector("#editor");
  editor.value = "first";
  const pending = router.flushSave();
  await Promise.resolve();
  editor.value = "  "; // whitespace is still a real edit after persistence
  const navigated = router.navigate(router.renderLibrary);
  release();
  expect(await pending).toBe(true);
  expect(await navigated).toBe(true);
  expect(writes).toEqual(["first", "  "]);
});

it("records the body that reached storage before saving a reversion", async () => {
  let release;
  const writes = [];
  const store = {
    saveNote: vi.fn(async ({ body }) => {
      writes.push(body);
      if (writes.length === 1) await new Promise((done) => { release = done; });
    }),
    getNote: vi.fn(async () => null),
    listIndex: vi.fn(async () => []),
    newId: () => "new",
  };
  const router = makeRouter(store);
  router.startNewDoc();
  const editor = document.querySelector("#editor");
  editor.value = "original";
  const first = router.flushSave();
  await Promise.resolve();
  editor.value = "changed";
  const second = router.flushSave();
  release();
  await Promise.all([first, second]);
  expect(writes).toEqual(["original", "changed"]);
  editor.value = "original";
  expect(router.editorDirty()).toBe(true);
});
