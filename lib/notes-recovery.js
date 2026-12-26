// Inspect, back up and repair the library independently of normal sync.
import { getNote, listIndex, newId, replaceAllNotes } from "./notes-store.js";
import { GitHubContentClient } from "./github-content.js";
import { deriveSnippet, deriveTitle } from "./notes.js";
import { loadSyncSettings, syncDestination, validateSyncRepo } from "./sync-settings.js";
import {
  byId, indexFromText, notePath, parseRemoteIndex, parseRemoteNote, serializeRemoteIndex,
} from "./notes-sync-plan.js";
import { saveSyncState, selectSyncDestination, withSyncLock } from "./notes-sync-state.js";

export const SYNC_RECOVERY_BACKUP_KEY = "notesSyncRecoveryBackup";
export const SYNC_RECOVERY_LOCK_KEY = "notesSyncRecoveryLock";
const RECOVERY_LOCK_TTL_MS = 5 * 60 * 1000;

const localStore = () => globalThis.chrome?.storage?.local ?? null;

export async function loadRecoveryBackup() {
  const data = await localStore()?.get(SYNC_RECOVERY_BACKUP_KEY);
  const backup = data?.[SYNC_RECOVERY_BACKUP_KEY];
  return backup && typeof backup === "object" ? backup : null;
}

async function saveRecoveryBackup(backup) {
  const s = localStore();
  if (!s) throw new Error("Local storage is unavailable; recovery was not started");
  await s.set({ [SYNC_RECOVERY_BACKUP_KEY]: backup });
  return backup;
}

export async function recoveryLocked() {
  const s = localStore();
  if (!s) return false;
  const data = await s.get(SYNC_RECOVERY_LOCK_KEY);
  const lock = data?.[SYNC_RECOVERY_LOCK_KEY];
  if (!lock || !Number.isFinite(lock.expiresAt)) return false;
  if (lock.expiresAt > Date.now()) return true;
  await s.remove(SYNC_RECOVERY_LOCK_KEY);
  return false;
}

function withRecoveryLock(work) {
  return withSyncLock(() => runRecovery(work));
}

async function runRecovery(work) {
  const s = localStore();
  const id = globalThis.crypto?.randomUUID?.() ?? `recovery-${Date.now()}-${Math.random()}`;
  if (s) {
    await s.set({
      [SYNC_RECOVERY_LOCK_KEY]: { id, expiresAt: Date.now() + RECOVERY_LOCK_TTL_MS },
    });
  }
  try {
    return await work();
  } finally {
    if (s) {
      const current = await s.get(SYNC_RECOVERY_LOCK_KEY);
      if (current?.[SYNC_RECOVERY_LOCK_KEY]?.id === id) await s.remove(SYNC_RECOVERY_LOCK_KEY);
    }
  }
}

function activeEntries(entries) {
  return parseRemoteIndex(entries).filter((entry) => !entry.deleted);
}

async function localSnapshot(deps = {}) {
  const index = await (deps.listIndex ?? listIndex)({ strict: true });
  const notes = [];
  for (const entry of index) {
    const note = await (deps.getNote ?? getNote)(entry.id);
    if (!note || note.id !== entry.id || typeof note.body !== "string" || note.updatedAt !== entry.updatedAt) {
      throw new Error("Local library changed or could not be backed up. Retry recovery.");
    }
    notes.push(note);
  }
  return { index, notes };
}

async function remoteSnapshot(client, remoteFile) {
  const indexFile = remoteFile === undefined ? await client.getFile("index.json") : remoteFile;
  const index = indexFromText(indexFile?.content);
  const notes = [];
  for (const entry of activeEntries(index)) {
    const file = await client.getFile(notePath(entry.id));
    if (!file) throw new Error(`GitHub is missing the note body for ${entry.id}`);
    const note = parseRemoteNote(file, entry);
    notes.push({ note, sha: file.sha });
  }
  return { indexFile, index, notes };
}

function recoveryCounts(localIndex, remoteIndex) {
  const local = byId(localIndex);
  const remote = byId(activeEntries(remoteIndex));
  const localOnly = [...local.keys()].filter((id) => !remote.has(id));
  const remoteOnly = [...remote.keys()].filter((id) => !local.has(id));
  const changed = [...local.keys()].filter((id) => {
    const other = remote.get(id);
    return other && other.updatedAt !== local.get(id).updatedAt;
  });
  return {
    localCount: local.size,
    remoteCount: remote.size,
    localOnly: localOnly.length,
    remoteOnly: remoteOnly.length,
    changed: changed.length,
  };
}

export async function inspectSyncRecovery(deps = {}) {
  const settings = deps.settings ?? await (deps.loadSettings ?? loadSyncSettings)();
  if (!settings) return { skipped: true, reason: "not-configured" };
  const client = deps.client ?? new GitHubContentClient({ ...settings, fetchImpl: deps.fetchImpl });
  await validateSyncRepo(client, settings);
  const localIndex = await (deps.listIndex ?? listIndex)({ strict: true });
  const remoteFile = await client.getFile("index.json");
  return {
    ...recoveryCounts(localIndex, indexFromText(remoteFile?.content)),
    owner: settings.owner,
    repo: settings.repo,
    branch: settings.branch || "main",
  };
}

async function replaceLocalFromRemote(deps, local, remote, nowTs) {
  const records = remote.notes.map(({ note }) => note);
  await (deps.replaceAllNotes ?? replaceAllNotes)(records, { expectedIndex: local.index });
  const synced = {};
  for (const { note, sha } of remote.notes) {
    synced[note.id] = { updatedAt: note.updatedAt, sha };
  }
  await (deps.saveState ?? saveSyncState)({
    synced,
    tombstones: {},
    ...(remote.indexFile?.sha ? { indexSha: remote.indexFile.sha } : {}),
    lastSyncAt: nowTs,
  });
  return { ok: true, strategy: "remote", noteCount: records.length, lastSyncAt: nowTs };
}

function sameRemoteNote(file, note) {
  if (!file) return false;
  try {
    const value = JSON.parse(file.content);
    return value?.id === note.id
      && value?.body === note.body
      && value?.createdAt === note.createdAt
      && value?.updatedAt === note.updatedAt;
  } catch {
    return false;
  }
}

async function replaceRemoteFromLocal(deps, client, settings, local, nowTs, attempt = 0) {
  const maxRetries = deps.maxConflictRetries ?? 2;
  // Taking a full backup can be slow. Recheck before publishing it or
  // retrying a conflict, in case the repo changed while we read the notes.
  const { repo } = await validateSyncRepo(client, settings);
  if (syncDestination(settings, repo) !== deps.destination) throw new Error("GitHub repository changed during recovery");
  try {
    const pushed = {};
    for (const note of local.notes) {
      const current = await client.getFile(notePath(note.id));
      if (sameRemoteNote(current, note)) {
        pushed[note.id] = { updatedAt: note.updatedAt, sha: current.sha };
        continue;
      }
      const result = await client.putFile(notePath(note.id), JSON.stringify(note, null, 2), {
        sha: current?.sha,
        message: `Recover Proofly note ${note.id} from this device`,
      });
      pushed[note.id] = { updatedAt: note.updatedAt, sha: result.sha };
    }

    // This read is intentionally immediately before the authoritative index
    // write. GitHub's Contents API requires the current blob sha.
    const latestIndexFile = await client.getFile("index.json");
    const latestRemoteIndex = indexFromText(latestIndexFile?.content);
    const localIds = new Set(local.notes.map((note) => note.id));
    const desiredIndex = serializeRemoteIndex(local.index.filter((entry) => localIds.has(entry.id)));
    let indexSha = latestIndexFile?.sha;
    if (!latestIndexFile || latestIndexFile.content !== desiredIndex) {
      const result = await client.putFile("index.json", desiredIndex, {
        sha: latestIndexFile?.sha,
        message: "Recover Proofly notes index from this device",
      });
      indexSha = result.sha;
    }

    // Once the index no longer references GitHub-only notes their bodies are
    // harmless orphans. Delete them afterwards so an interrupted recovery can
    // never leave index cards pointing at missing files.
    for (const entry of activeEntries(latestRemoteIndex)) {
      if (localIds.has(entry.id)) continue;
      const current = await client.getFile(notePath(entry.id));
      if (current) {
        await client.deleteFile(notePath(entry.id), {
          sha: current.sha,
          message: `Remove GitHub-only Proofly note ${entry.id} after recovery`,
        });
      }
    }

    await (deps.saveState ?? saveSyncState)({
      synced: pushed,
      tombstones: {},
      ...(indexSha ? { indexSha } : {}),
      lastSyncAt: nowTs,
    });
    return { ok: true, strategy: "local", noteCount: local.notes.length, lastSyncAt: nowTs };
  } catch (error) {
    if (error?.retryableConflict && attempt < maxRetries) {
      return replaceRemoteFromLocal(deps, client, settings, local, nowTs, attempt + 1);
    }
    throw error;
  }
}

function recoveryIndex(notes) {
  return notes.map((note) => ({
    id: note.id,
    title: deriveTitle(note.body),
    snippet: deriveSnippet(note.body),
    updatedAt: note.updatedAt,
  }));
}

function mergeRecoverySnapshots(local, remote, deps = {}) {
  const localNotes = new Map(local.notes.map((note) => [note.id, note]));
  const remoteNotes = new Map(remote.notes.map(({ note }) => [note.id, note]));
  const reservedIds = new Set([...localNotes.keys(), ...remoteNotes.keys()]);
  const notes = [];
  let conflictsPreserved = 0;

  function conflictId() {
    let id;
    do { id = (deps.newId ?? newId)(); } while (reservedIds.has(id));
    reservedIds.add(id);
    return id;
  }

  for (const id of [...reservedIds]) {
    const localNote = localNotes.get(id);
    const remoteNote = remoteNotes.get(id);
    if (!localNote) {
      notes.push(remoteNote);
      continue;
    }
    if (!remoteNote) {
      notes.push(localNote);
      continue;
    }
    if (localNote.body === remoteNote.body) {
      notes.push(localNote.updatedAt >= remoteNote.updatedAt ? localNote : remoteNote);
      continue;
    }

    const localWins = localNote.updatedAt >= remoteNote.updatedAt;
    const winner = localWins ? localNote : remoteNote;
    const loser = localWins ? remoteNote : localNote;
    notes.push(winner, {
      ...loser,
      id: conflictId(),
      body: `(conflict) ${loser.body}`,
    });
    conflictsPreserved += 1;
  }

  return { notes, index: recoveryIndex(notes), conflictsPreserved };
}

export async function recoverNotesSync(strategy, deps = {}) {
  if (!["merge", "remote", "local"].includes(strategy)) {
    throw new TypeError(`Unknown notes sync recovery strategy: ${strategy}`);
  }
  return withRecoveryLock(async () => {
    const settings = deps.settings ?? await (deps.loadSettings ?? loadSyncSettings)();
    if (!settings) return { ok: true, skipped: true, reason: "not-configured" };
    const client = deps.client ?? new GitHubContentClient({ ...settings, fetchImpl: deps.fetchImpl });
    const { repo } = await validateSyncRepo(client, settings);
    const destination = syncDestination(settings, repo);
    const local = await localSnapshot(deps);
    const remote = await remoteSnapshot(client);
    if (!remote.indexFile && strategy === "remote") {
      throw new Error("GitHub has no index.json to restore");
    }
    const nowTs = deps.now?.() ?? Date.now();
    const backup = {
      createdAt: nowTs,
      strategy,
      repository: `${settings.owner}/${settings.repo}`,
      branch: settings.branch || "main",
      local: { index: local.index, notes: local.notes },
      remote: {
        index: remote.index,
        notes: remote.notes.map(({ note }) => note),
      },
    };
    await (deps.saveBackup ?? saveRecoveryBackup)(backup);
    if (!deps.saveState) await selectSyncDestination(destination, remote.indexFile?.sha ?? null);
    deps = { ...deps, destination };

    if (strategy === "remote") return replaceLocalFromRemote(deps, local, remote, nowTs);
    if (strategy === "local") return replaceRemoteFromLocal(deps, client, settings, local, nowTs);

    // A repair deliberately does not reuse the ordinary three-way run. A
    // stale baseline is one cause of the sha wedge this flow exists to fix.
    // Build a lossless canonical library from the two snapshots, publish it
    // using freshly-read shas, then replace local storage and commit the new
    // baseline only after both sides succeeded.
    const merged = mergeRecoverySnapshots(local, remote, deps);
    let recoveredState = null;
    const result = await replaceRemoteFromLocal({
      ...deps,
      maxConflictRetries: deps.maxConflictRetries ?? 2,
      saveState: async (state) => { recoveredState = state; return state; },
    }, client, settings, merged, nowTs);
    await (deps.replaceAllNotes ?? replaceAllNotes)(merged.notes, { expectedIndex: local.index });
    await (deps.saveState ?? saveSyncState)(recoveredState);
    return {
      ...result,
      strategy: "merge",
      changedLocal: true,
      conflictsPreserved: merged.conflictsPreserved,
    };
  });
}
