// lib/notes-store.js — persistence for the notes library, a thin async wrapper
// over chrome.storage.local. Guards a missing API the same way rewrite.js's
// promptStore() does (returns empty / no-ops when chrome.storage is absent), so
// jsdom and non-extension contexts don't throw.
//
// Storage shape (one key per note keeps frequent auto-saves cheap — saving
// rewrites one body, not a giant array):
//   "note:<id>"     -> { id, body, createdAt, updatedAt }   (the full record)
//   "noteIndex"     -> [{ id, title, snippet, updatedAt, pinned? }]  (lightweight cards)
//   "schemaVersion" -> number                               (migration hook)
//
// title/snippet are DERIVED from the body at save time (see lib/notes.js) and
// denormalised into the index so the library renders without loading any body.

import { compareByRecency, deriveSnippet, deriveTitle } from "./notes.js";

export const SYNC_STATE_KEY = "syncState";
const TRASH_KEY = "noteTrash";
const KEEP_DELETED_KEY = "keepDeletedNotes";
const RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const INDEX_KEY = "noteIndex";
const SCHEMA_KEY = "schemaVersion";
export const SCHEMA_VERSION = 1;

// A sync pull/delete can be planned from an older index snapshot. Callers
// pass expectedUpdatedAt so the mutation is skipped atomically if the note was
// edited locally after that snapshot was taken.
export class NoteVersionConflictError extends Error {
  constructor(id, expectedUpdatedAt, actualUpdatedAt) {
    super(`Note ${id} changed while it was being synced`);
    this.name = "NoteVersionConflictError";
    this.code = "note_version_conflict";
    this.id = id;
    this.expectedUpdatedAt = expectedUpdatedAt;
    this.actualUpdatedAt = actualUpdatedAt;
  }
}

const noteKey = (id) => `note:${id}`;

// Mutations can originate in multiple extension contexts (the side panel,
// options page, and service worker). A module-level promise only serializes
// callers in one context. Web Locks provides the same critical section across
// all extension contexts, with the local queue as a fallback for older test
// and non-browser environments.
let mutationTail = Promise.resolve();

export function withNotesLock(work) {
  const locks = globalThis.navigator?.locks;
  if (locks?.request) return locks.request("proofly-notes-store", { mode: "exclusive" }, work);
  const result = mutationTail.then(work, work);
  mutationTail = result.catch(() => {});
  return result;
}

// chrome.storage.local, or null in jsdom / a non-extension page.
const store = () => globalThis.chrome?.storage?.local ?? null;

// Opaque, never-parsed note id. UUIDs sort arbitrarily but stably (the index
// tie-breaks on id), so equal-timestamp notes never flap. crypto.randomUUID is
// present in the extension and modern test runtimes; the fallback keeps a
// non-extension context from throwing.
export function newId() {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  return `id-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e9).toString(36)}`;
}

function validEntry(e) {
  return !!e && typeof e === "object" && typeof e.id === "string" && !!e.id;
}

function normalizeRecord(note) {
  if (!note || typeof note.id !== "string" || !note.id) return null;
  const updatedAt = Number(note.updatedAt);
  if (!Number.isFinite(updatedAt)) return null;
  const body = typeof note.body === "string" ? note.body : "";
  return {
    id: note.id,
    body,
    createdAt: Number.isFinite(note.createdAt) ? note.createdAt : updatedAt,
    updatedAt,
  };
}

function normalizeRecords(notes) {
  const records = [];
  const seen = new Set();
  for (const note of notes ?? []) {
    const record = normalizeRecord(note);
    if (!record || seen.has(record.id)) continue;
    records.push(record);
    seen.add(record.id);
  }
  return { records, seen };
}

function pinnedIds(index) {
  return new Set(Array.isArray(index) ? index.filter((entry) => entry?.pinned === true).map((entry) => entry.id) : []);
}

function indexEntry(record, pinned = false) {
  return {
    id: record.id,
    ...(pinned ? { pinned: true } : {}),
    title: deriveTitle(record.body),
    snippet: deriveSnippet(record.body),
    updatedAt: record.updatedAt,
  };
}

function assertExpectedVersion(index, id, expectedUpdatedAt) {
  if (expectedUpdatedAt === undefined) return;
  const current = index.find((entry) => validEntry(entry) && entry.id === id);
  const actual = Number.isFinite(Number(current?.updatedAt)) ? Number(current.updatedAt) : null;
  const expected = expectedUpdatedAt === null ? null : Number(expectedUpdatedAt);
  if (actual !== expected) throw new NoteVersionConflictError(id, expectedUpdatedAt, actual);
}

// Raw index array, or null when storage could not be read. Callers rendering
// the library treat a read failure as empty. Mutations must distinguish that
// failure from a genuinely missing index, otherwise a transient read error
// can rewrite the whole index as [] and hide every note.
async function readIndex(s) {
  try {
    const data = await s.get(INDEX_KEY);
    const list = data?.[INDEX_KEY];
    return list === undefined ? [] : Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

// The library's view of the world: index entries, sorted (updatedAt desc, then
// id desc). Simple and deterministic — no reconciliation/self-heal. Divergence
// is made structurally benign by the write ordering in saveNote/deleteNote: the
// only thing a failed write can leave is an orphan body with no index entry,
// which is invisible here (and harmless). An index entry pointing at a missing
// body is impossible by construction.
export async function listIndex({ strict = false } = {}) {
  const s = store();
  if (!s) return [];
  const index = await readIndex(s);
  if (strict && (!index || !index.every(validEntry))) throw new Error("Could not read the notes index");
  return (index ?? []).filter(validEntry).sort(compareByRecency);
}

// Pinning is a local display preference. Serialize it with content edits
// but leave note bodies, updatedAt, and the GitHub sync baseline untouched.
export function setNotePinned(id, pinned) {
  return withNotesLock(async () => {
    const s = store();
    const index = await readIndex(s);
    const entry = index?.find((item) => item?.id === id);
    if (!entry) throw new Error("Note unavailable");
    if (pinned) entry.pinned = true;
    else delete entry.pinned;
    await s.set({ [INDEX_KEY]: index });
    return index.filter(validEntry).sort(compareByRecency);
  });
}

// The full record for an open note, or null if absent.
export async function getNote(id) {
  const s = store();
  if (!s) return null;
  try {
    const data = await s.get(noteKey(id));
    const note = data?.[noteKey(id)];
    return note && typeof note === "object" ? note : null;
  } catch {
    return null;
  }
}

// Upsert a note: re-derive title/snippet, stamp updatedAt (= `now`, injected so
// callers stay deterministic), and write the body FIRST, then the index entry.
// That order means a half-completed save can only orphan a body (invisible),
// never produce a card that opens to nothing. Returns the saved record, or null
// when storage is absent.
export async function saveNote(note, now = Date.now(), { expectedUpdatedAt } = {}) {
  const s = store();
  if (!s) return null;
  return withNotesLock(async () => {
    const { id } = note;
    const body = typeof note.body === "string" ? note.body : "";
    const createdAt = Number.isFinite(note.createdAt) ? note.createdAt : now;
    const record = { id, body, createdAt, updatedAt: now };
    const existing = await readIndex(s);
    if (existing === null) throw new Error("Could not read the notes index");
    assertExpectedVersion(existing, id, expectedUpdatedAt);

    // Keep the body-before-index ordering. The index read happens before the
    // body write so a read failure cannot leave a new invisible body behind.
    await s.set({ [noteKey(id)]: record });

    const entry = indexEntry(record, existing.some((e) => e?.id === id && e.pinned === true));
    const index = existing.filter((e) => validEntry(e) && e.id !== id);
    index.push(entry);
    await s.set({ [INDEX_KEY]: index, [SCHEMA_KEY]: SCHEMA_VERSION });

    return record;
  });
}

// Delete a note: remove the index entry FIRST, then the body — the mirror of
// saveNote's ordering, so a half-completed delete also only ever orphans a body.
export async function deleteNote(id, { expectedUpdatedAt, deletedAt } = {}) {
  const s = store();
  if (!s) return;
  return withNotesLock(async () => {
    const existing = await readIndex(s);
    if (existing === null) throw new Error("Could not read the notes index");
    assertExpectedVersion(existing, id, expectedUpdatedAt);
    const index = existing.filter((e) => validEntry(e) && e.id !== id);
    const changes = { [INDEX_KEY]: index, [SCHEMA_KEY]: SCHEMA_VERSION };
    // Only a library deletion originates a tombstone. Commit it, the optional
    // local copy and the index in one write before removing the active body.
    if (deletedAt !== undefined) {
      const data = await s.get([SYNC_STATE_KEY, KEEP_DELETED_KEY]);
      const state = data[SYNC_STATE_KEY] ?? {};
      changes[SYNC_STATE_KEY] = {
        ...state, tombstones: { ...state.tombstones, [id]: deletedAt },
      };
      if (data[KEEP_DELETED_KEY] === true) {
        const record = (await s.get(noteKey(id)))[noteKey(id)];
        if (!record || record.id !== id) throw new Error("Could not load the note for Trash");
        changes[TRASH_KEY] = [
          { ...record, id: newId(), deletedAt }, ...activeTrash((await s.get(TRASH_KEY))[TRASH_KEY], deletedAt),
        ];
      }
    }
    await s.set(changes);
    await s.remove(noteKey(id));
  });
}

// Replace the visible library as one recovery operation. Every incoming body
// lands before the authoritative index, and obsolete bodies are removed only
// after that index is safe. A failure therefore still has the same benign
// shape as ordinary saves/deletes: at worst there are invisible orphan bodies,
// never cards that open to a missing note.
export async function replaceAllNotes(notes, { expectedIndex } = {}) {
  const s = store();
  if (!s) return [];
  return withNotesLock(async () => {
    const { records, seen } = normalizeRecords(notes);

    // Read before any writes so a transient get-all failure cannot publish an
    // empty replacement index and then delete the existing bodies.
    const previous = await s.get(null);
    if (expectedIndex) {
      const latest = previous[INDEX_KEY] ?? [];
      if (latest.length !== expectedIndex.length) throw new Error("Local library changed during recovery");
      for (const { id, updatedAt } of expectedIndex) assertExpectedVersion(latest, id, updatedAt);
    }
    for (const record of records) await s.set({ [noteKey(record.id)]: record });

    const pinned = pinnedIds(previous[INDEX_KEY] ?? []);
    const index = records.map((record) => indexEntry(record, pinned.has(record.id)));
    await s.set({ [INDEX_KEY]: index, [SCHEMA_KEY]: SCHEMA_VERSION });

    const obsolete = Object.keys(previous ?? {})
      .filter((key) => key.startsWith("note:") && !seen.has(key.slice("note:".length)));
    if (obsolete.length) await s.remove(obsolete);
    return records;
  });
}

// Every full record in the library, index order (for "Export all"). Reads the
// index first so orphan bodies (invisible in the library) stay invisible here.
export async function listNotes() {
  const s = store();
  if (!s) return [];
  const index = await listIndex();
  if (!index.length) return [];
  const keys = index.map((e) => noteKey(e.id));
  let data;
  try {
    data = await s.get(keys);
  } catch {
    return [];
  }
  return index
    .map((e) => data?.[noteKey(e.id)])
    .filter((n) => n && typeof n === "object" && typeof n.id === "string");
}

// Upsert a batch of notes KEEPING their own timestamps (unlike saveNote, which
// stamps `now`) — the import path, where updatedAt is the note's provenance and
// decides the library order. Same write ordering as saveNote: every body lands
// before the single index rewrite, so a failure only ever orphans bodies.
// Callers decide which notes to write (see planImport); this writes all given.
export async function mergeNotes(notes) {
  const s = store();
  if (!s) return [];
  return withNotesLock(async () => {
    const { records, seen } = normalizeRecords(notes);
    if (!records.length) return [];

    const existing = await readIndex(s);
    if (existing === null) throw new Error("Could not read the notes index");
    for (const record of records) await s.set({ [noteKey(record.id)]: record });

    const pinned = pinnedIds(existing);
    const index = existing.filter((e) => validEntry(e) && !seen.has(e.id));
    for (const record of records) {
      index.push(indexEntry(record, pinned.has(record.id)));
    }
    await s.set({ [INDEX_KEY]: index, [SCHEMA_KEY]: SCHEMA_VERSION });
    return records;
  });
}


// Trash belongs to this profile. It never appears in the live index or a
// sync/export. Restoring creates a new note so the original tombstone still
// applies to other devices and a newer edit cannot be overwritten.
function activeTrash(items = [], now) {
  return items.filter((item) => now - item.deletedAt < RETENTION_MS);
}

export async function loadTrash(now = Date.now()) {
  return withNotesLock(async () => {
    const s = store();
    const data = await s.get([TRASH_KEY, KEEP_DELETED_KEY]);
    const items = data[TRASH_KEY] ?? [];
    const active = activeTrash(items, now);
    if (items.length !== active.length) await s.set({ [TRASH_KEY]: active });
    return {
      enabled: data[KEEP_DELETED_KEY] === true,
      entries: active.map(({ id, body, deletedAt }) => ({ id, title: deriveTitle(body), deletedAt })),
    };
  });
}

export function setTrashEnabled(enabled) {
  return withNotesLock(() => store().set({ [KEEP_DELETED_KEY]: enabled === true }));
}

export function removeFromTrash(id, { restore = false, now = Date.now() } = {}) {
  return withNotesLock(async () => {
    const s = store();
    const items = activeTrash((await s.get(TRASH_KEY))[TRASH_KEY], now);
    const changes = { [TRASH_KEY]: items.filter((item) => item.id !== id) };
    if (restore) {
      const saved = items.find((item) => item.id === id);
      if (!saved) throw new Error("This note is no longer in Trash");
      const index = await readIndex(s);
      if (index === null) throw new Error("Could not read the notes index");
      const record = { id: newId(), body: saved.body, createdAt: saved.createdAt, updatedAt: now };
      await s.set({ [noteKey(record.id)]: record });
      changes[INDEX_KEY] = [...index, indexEntry(record)];
      changes[SCHEMA_KEY] = SCHEMA_VERSION;
    }
    await s.set(changes);
  });
}
