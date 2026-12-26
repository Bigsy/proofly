// Ordinary GitHub sync. Keep the public entry points together for the UI.
import { deleteNote, getNote, listIndex, newId, saveNote } from "./notes-store.js";
import { GitHubContentClient } from "./github-content.js";
import { loadSyncSettings, syncDestination, validateSyncRepo } from "./sync-settings.js";
import {
  indexFromText, notePath, parseRemoteIndex, parseRemoteNote, planSync, serializeRemoteIndex,
} from "./notes-sync-plan.js";
import { loadSyncState, saveSyncState, selectSyncDestination, withSyncLock } from "./notes-sync-state.js";
import { recoveryLocked } from "./notes-recovery.js";

export { SYNC_STATE_KEY } from "./notes-store.js";
export { loadSyncState, saveSyncState };
export {
  normalizeSyncState, parseRemoteIndex, planSync, REMOTE_SCHEMA_VERSION, serializeRemoteIndex, TOMBSTONE_TTL_MS,
} from "./notes-sync-plan.js";
export {
  inspectSyncRecovery, loadRecoveryBackup, recoverNotesSync, SYNC_RECOVERY_BACKUP_KEY, SYNC_RECOVERY_LOCK_KEY,
} from "./notes-recovery.js";

function makeRemoteIndex(plan) {
  return parseRemoteIndex(plan.newIndex)
    .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
}

export async function runSync(deps = {}) {
  return withSyncLock(() => runSyncOnce(deps));
}

// Keep the losing side of a both-moved conflict as its own "(conflict)" note
// instead of silently dropping the older edit. The copy is a plain local
// note — the next sync pushes it like any other. Copy-BEFORE-overwrite
// ordering: a mid-run failure can at worst re-create the copy on retry (a
// benign duplicate); the reverse order could lose the edit for good.
async function preserveConflictCopy(deps, loser, fallbackCreatedAt) {
  const body = typeof loser?.body === "string" ? loser.body : "";
  if (!body.trim()) return;
  await (deps.saveNote ?? saveNote)({
    id: (deps.newId ?? newId)(),
    body: `(conflict) ${body}`, // first line derives the title → visibly marked
    createdAt: loser.createdAt ?? fallbackCreatedAt,
  }, loser.updatedAt);
}

function conflictKey(id, note) {
  return `${id}\u0000${note?.updatedAt ?? ""}\u0000${note?.body ?? ""}`;
}

async function runSyncOnce(deps, attempt = 0, context = { preservedConflicts: new Set() }) {
  const settings = deps.settings ?? await (deps.loadSettings ?? loadSyncSettings)();
  if (!settings) return { ok: true, skipped: true, reason: "not-configured" };
  if (!deps.ignoreRecoveryLock && await recoveryLocked()) {
    return { ok: true, skipped: true, reason: "recovery-in-progress" };
  }

  const client = deps.client ?? new GitHubContentClient({ ...settings, fetchImpl: deps.fetchImpl });
  const { repo } = await validateSyncRepo(client, settings);
  const destination = syncDestination(settings, repo);
  if (context.destination && context.destination !== destination) throw new Error("GitHub repository changed during sync");
  context.destination = destination;
  // Capture the baseline before the GET so saveSyncState can distinguish a
  // concurrent local deletion from one that this run actually observed.
  const selected = !!deps.loadState || await selectSyncDestination(destination);
  const before = await (deps.loadState ?? loadSyncState)(destination);
  const localIndex = await (deps.listIndex ?? listIndex)({ strict: true });
  const remoteFile = await client.getFile("index.json");
  const remoteIndex = indexFromText(remoteFile?.content);
  let state = before;
  if (!selected) {
    await selectSyncDestination(destination, remoteFile?.sha ?? null);
    if (before.indexSha !== remoteFile?.sha) state = await loadSyncState();
  }
  const nowTs = deps.now?.() ?? Date.now();
  const plan = planSync(localIndex, state.tombstones, state, remoteIndex, { now: nowTs });
  const conflictWinners = new Map(plan.conflicts.map((c) => [c.id, c.winner]));
  const remoteEntries = new Map(remoteIndex.map((entry) => [entry.id, entry]));
  const skipPullIds = () => new Set(
    typeof deps.skipPullIds === "function" ? deps.skipPullIds() : deps.skipPullIds ?? [],
  );
  const skippedPulls = [];

  const pulledIds = [];
  let pushed = 0;
  const deletedLocalIds = [];
  const deletedRemoteIds = [];
  // Use the local index from BEFORE the network request. The store checks
  // this version under the same lock as the write, including absent notes.
  const localVersions = new Map(localIndex.map(({ id, updatedAt }) => [id, updatedAt]));
  const nextState = plan.newSyncState;
  const persistState = () => deps.saveState ? deps.saveState(nextState, destination) : saveSyncState(nextState, state);
  async function keepConflict(id, loser, winner) {
    if (!loser || loser.body === winner.body) return;
    const key = conflictKey(id, loser);
    if (context.preservedConflicts.has(key)) return;
    await preserveConflictCopy(deps, loser, nowTs);
    context.preservedConflicts.add(key);
  }
  nextState.indexSha = remoteFile?.sha;

  try {
    for (const entry of plan.pulls) {
      if (skipPullIds().has(entry.id)) {
        skippedPulls.push(entry.id);
        continue;
      }
      const file = await client.getFile(notePath(entry.id));
      if (!file) throw new Error(`GitHub is missing the note body for ${entry.id}`);
      const note = parseRemoteNote(file, entry);
      if (conflictWinners.get(entry.id) === "remote") {
        const loser = await (deps.getNote ?? getNote)(entry.id);
        if (!loser || loser.updatedAt !== localVersions.get(entry.id)) {
          skippedPulls.push(entry.id);
          continue;
        }
        await keepConflict(entry.id, loser, note);
      }
      if (skipPullIds().has(entry.id)) {
        skippedPulls.push(entry.id);
        continue;
      }
      try {
        await (deps.saveNote ?? saveNote)(note, note.updatedAt, {
          expectedUpdatedAt: localVersions.get(entry.id) ?? null,
        });
      } catch (error) {
        if (error?.code === "note_version_conflict") {
          skippedPulls.push(entry.id);
          continue;
        }
        throw error;
      }
      nextState.synced[entry.id] = { updatedAt: note.updatedAt, sha: file.sha };
      delete nextState.tombstones[entry.id];
      pulledIds.push(entry.id);
    }

    for (const entry of plan.localDeletes) {
      if (skipPullIds().has(entry.id)) {
        skippedPulls.push(entry.id);
        continue;
      }
      try {
        await (deps.deleteNote ?? deleteNote)(entry.id, {
          expectedUpdatedAt: localVersions.get(entry.id) ?? null,
        });
      } catch (error) {
        if (error?.code === "note_version_conflict") continue;
        throw error;
      }
      delete nextState.synced[entry.id];
      deletedLocalIds.push(entry.id);
    }

    for (const entry of plan.pushes) {
      const note = await (deps.getNote ?? getNote)(entry.id);
      // Do not publish an index for an absent or newer local body.
      if (!note || note.updatedAt !== entry.updatedAt) {
        throw Object.assign(new Error("Local note changed during sync"), { retryableConflict: true });
      }
      let remoteLoserSha;
      if (conflictWinners.get(entry.id) === "local") {
        const remoteLoser = await client.getFile(notePath(entry.id));
        if (remoteLoser) {
          const parsed = parseRemoteNote(remoteLoser, remoteEntries.get(entry.id));
          remoteLoserSha = remoteLoser.sha;
          // A new destination may already contain identical notes. Establish
          // their baseline without rewriting every body in the library.
          if (parsed.updatedAt === note.updatedAt && parsed.createdAt === note.createdAt && parsed.body === note.body) {
            nextState.synced[entry.id] = { updatedAt: note.updatedAt, sha: remoteLoserSha };
            delete nextState.tombstones[entry.id];
            continue;
          }
          await keepConflict(entry.id, parsed, note);
        }
      }
      const result = await client.putFile(notePath(entry.id), JSON.stringify(note, null, 2), {
        // The remote index can be newer than our baseline. We just fetched
        // the current body above, so its SHA is the only safe write token.
        sha: remoteLoserSha ?? state.synced?.[entry.id]?.sha,
        message: `Sync Proofly note ${entry.id}`,
      });
      nextState.synced[entry.id] = { updatedAt: note.updatedAt, sha: result.sha };
      pushed++;
      delete nextState.tombstones[entry.id];
    }

    const mergedIndex = makeRemoteIndex(plan);

    // Write the index whenever its CONTENT is out of date, not merely when
    // this run pushed something: a previous run may have pushed note files
    // and then failed on the index (its shas are persisted, so the re-run
    // plans no pushes) — the index write is still owed or other devices
    // never learn about those notes.
    const desiredIndex = serializeRemoteIndex(mergedIndex);
    if (!remoteFile || remoteFile.content !== desiredIndex) {
      const indexResult = await client.putFile("index.json", desiredIndex, {
        sha: remoteFile?.sha,
        message: "Sync Proofly notes index",
      });
      nextState.indexSha = indexResult.sha;
    }
    // Publish the tombstone index before deleting the body. If the body
    // deletion fails, the index is already safe and the retained tombstone
    // makes the next run retry cleanup instead of resurrecting the note.
    for (const entry of plan.remoteDeletes) {
      const current = await client.getFile(notePath(entry.id));
      if (current) {
        const body = JSON.parse(current.content);
        if (body?.id !== entry.id || !Number.isFinite(body.updatedAt) || body.updatedAt > entry.updatedAt) {
          throw Object.assign(new Error("Remote note changed during deletion"), { retryableConflict: true });
        }
      }
      await client.deleteFile(notePath(entry.id), {
        sha: current?.sha ?? state.synced?.[entry.id]?.sha,
        message: `Delete Proofly note ${entry.id}`,
      });
      delete nextState.synced[entry.id];
      delete nextState.tombstones[entry.id];
      deletedRemoteIds.push(entry.id);
    }
    nextState.lastSyncAt = deps.now?.() ?? Date.now();
    await persistState();
    return {
      ok: true,
      changedLocal: pulledIds.length > 0 || deletedLocalIds.length > 0,
      pulledIds,
      skippedPulls,
      pushed,
      deletedRemote: deletedRemoteIds.length,
      deletedLocal: deletedLocalIds.length,
      lastSyncAt: nextState.lastSyncAt,
    };
  } catch (e) {
    // Earlier steps of this run already happened: pushed notes moved their
    // remote files to NEW shas, pulls landed locally. Persist what they
    // earned before bailing — the retry (and every later sync) re-reads
    // state from storage, and a re-push with the pre-run sha would 409
    // forever (the stale-sha wedge). lastSyncAt stays unset: the run never
    // claims success. A persistence failure must not mask the sync error.
    try { await persistState(); } catch { /* keep e */ }
    // Retrying once handles the common index/note race; a second mid-stream
    // conflict surfaces for the next user-triggered sync rather than looping
    // commits indefinitely.
    if (e.retryableConflict && attempt < (deps.maxConflictRetries ?? 1)) {
      return runSyncOnce({ ...deps, settings, client }, attempt + 1, context);
    }
    throw e;
  }
}
