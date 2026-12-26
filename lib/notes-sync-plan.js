// Pure three-way merge and shared GitHub file formats for notes.
export const REMOTE_SCHEMA_VERSION = 1;
export const TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const notePath = (id) => `notes/${encodeURIComponent(id)}.json`;

function normalizeEntry(entry) {
  if (!entry || typeof entry !== "object" || typeof entry.id !== "string" || !entry.id) return null;
  const updatedAt = Number(entry.updatedAt);
  if (!Number.isFinite(updatedAt)) return null;
  if (entry.deleted) return { id: entry.id, deleted: true, updatedAt };
  return {
    id: entry.id,
    title: typeof entry.title === "string" ? entry.title : "",
    snippet: typeof entry.snippet === "string" ? entry.snippet : "",
    updatedAt,
  };
}

export function parseRemoteIndex(value) {
  const list = Array.isArray(value) ? value : value?.notes;
  if (!Array.isArray(list)) return [];
  return list.map(normalizeEntry).filter(Boolean);
}

export function serializeRemoteIndex(entries) {
  return JSON.stringify({
    schemaVersion: REMOTE_SCHEMA_VERSION,
    notes: entries.map(normalizeEntry).filter(Boolean),
  }, null, 2);
}

export function normalizeSyncState(value) {
  const synced = {};
  for (const [id, meta] of Object.entries(value?.synced ?? {})) {
    const updatedAt = Number(meta?.updatedAt);
    if (!id || !Number.isFinite(updatedAt)) continue;
    synced[id] = { updatedAt, ...(typeof meta.sha === "string" ? { sha: meta.sha } : {}) };
  }
  const tombstones = {};
  for (const [id, ts] of Object.entries(value?.tombstones ?? {})) {
    const deletedAt = Number(ts);
    if (id && Number.isFinite(deletedAt)) tombstones[id] = deletedAt;
  }
  return {
    synced,
    tombstones,
    ...(typeof value?.indexSha === "string" ? { indexSha: value.indexSha } : {}),
    ...(Number.isFinite(value?.lastSyncAt) ? { lastSyncAt: value.lastSyncAt } : {}),
  };
}

export function byId(entries) {
  const map = new Map();
  for (const entry of entries ?? []) {
    const normalized = normalizeEntry(entry);
    if (normalized) map.set(normalized.id, normalized);
  }
  return map;
}

function moved(entry, base) {
  if (!entry) return false;
  if (!base) return true;
  return entry.updatedAt > base.updatedAt;
}

function newer(a, b) {
  if (!a) return b;
  if (!b) return a;
  if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? a : b;
  return a;
}

function prunedTombstones(tombstones, now) {
  const out = {};
  for (const [id, ts] of Object.entries(tombstones ?? {})) {
    if (now - ts <= TOMBSTONE_TTL_MS) out[id] = ts;
  }
  return out;
}

export function planSync(localIndex, localTombstones, syncState, remoteIndex, options = {}) {
  const now = options.now ?? Date.now();
  const local = byId(localIndex);
  const remote = byId(parseRemoteIndex(remoteIndex));
  const bases = normalizeSyncState(syncState).synced;
  const tombstones = prunedTombstones(localTombstones ?? {}, now);

  const pulls = [];
  const pushes = [];
  const localDeletes = [];
  const remoteDeletes = [];
  const conflicts = []; // both sides moved: { id, winner: "local"|"remote" }
  const merged = new Map();
  const ids = new Set([...local.keys(), ...remote.keys(), ...Object.keys(tombstones), ...Object.keys(bases)]);

  for (const id of ids) {
    const l = local.get(id) ?? null;
    const r = remote.get(id) ?? null;
    const localDel = tombstones[id] ? { id, deleted: true, updatedAt: tombstones[id] } : null;
    const base = bases[id] ?? null;
    const localState = newer(l, localDel);
    const remoteState = r;

    if (localState?.deleted && (!remoteState || localState.updatedAt >= remoteState.updatedAt)) {
      remoteDeletes.push({ id, updatedAt: localState.updatedAt });
      merged.set(id, localState);
      continue;
    }

    if (remoteState?.deleted && (!localState || remoteState.updatedAt >= localState.updatedAt)) {
      if (l) localDeletes.push({ id, updatedAt: remoteState.updatedAt });
      merged.set(id, remoteState);
      continue;
    }

    if (l && !r) {
      pushes.push(l);
      merged.set(id, l);
      continue;
    }
    if (!l && r && !r.deleted) {
      pulls.push(r);
      merged.set(id, r);
      continue;
    }
    if (!l && !r) continue;

    const localMoved = moved(l, base);
    const remoteMoved = moved(r, base);
    if (localMoved && !remoteMoved) {
      pushes.push(l);
      merged.set(id, l);
    } else if (remoteMoved && !localMoved) {
      pulls.push(r);
      merged.set(id, r);
    } else if (localMoved && remoteMoved) {
      // Newer updatedAt wins the id; the loser is NOT silently dropped —
      // runSync preserves its body as a "(conflict)" copy (cheap insurance
      // against real data loss when two devices edited the same note).
      if (l.updatedAt >= r.updatedAt) {
        pushes.push(l);
        merged.set(id, l);
        conflicts.push({ id, winner: "local" });
      } else {
        pulls.push(r);
        merged.set(id, r);
        conflicts.push({ id, winner: "remote" });
      }
    } else {
      merged.set(id, l ?? r);
    }
  }

  const newIndex = [...merged.values()]
    .filter((e) => !e.deleted || now - e.updatedAt <= TOMBSTONE_TTL_MS)
    .sort((a, b) => b.updatedAt - a.updatedAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));

  const newSyncState = normalizeSyncState(syncState);
  newSyncState.tombstones = tombstones;
  return { pulls, pushes, localDeletes, remoteDeletes, conflicts, newIndex, newSyncState };
}

export function indexFromText(text) {
  if (text == null) return [];
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("GitHub index.json is not valid JSON");
  }
  const list = Array.isArray(value) ? value : value?.notes;
  if (!Array.isArray(list)) throw new Error("GitHub index.json has an invalid shape");
  if (value.schemaVersion != null && value.schemaVersion !== REMOTE_SCHEMA_VERSION) {
    throw new Error("Unsupported GitHub index.json schema");
  }
  if (list.some((e) => !Number.isFinite(e?.updatedAt)
    || (e.deleted !== undefined && typeof e.deleted !== "boolean"))
    || new Set(list.map((e) => e.id)).size !== list.length) {
    throw new Error("GitHub index.json contains invalid or duplicate notes");
  }
  const parsed = parseRemoteIndex(list);
  if (parsed.length !== list.length) throw new Error("GitHub index.json contains an invalid note entry");
  return parsed;
}

export function parseRemoteNote(file, entry) {
  let note;
  try { note = JSON.parse(file.content); } catch {
    throw new Error(`GitHub note ${entry.id} is not valid JSON`);
  }
  if (!note || note.id !== entry.id || typeof note.body !== "string"
    || !Number.isFinite(note.updatedAt) || note.updatedAt !== entry.updatedAt) {
    throw new Error(`GitHub note ${entry.id} has an invalid shape`);
  }
  return note;
}
