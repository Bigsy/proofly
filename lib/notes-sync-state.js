// Sync progress is shared by automatic sync and explicit recovery.
import { SYNC_STATE_KEY, withNotesLock } from "./notes-store.js";
import { normalizeSyncState } from "./notes-sync-plan.js";

const localStore = () => globalThis.chrome?.storage?.local ?? null;
const TARGET_KEY = "notesSyncDestination";
const archiveKey = (destination) => `syncState:${destination}`;

// Called under the sync lock. Keep the active state at syncState so a local
// delete can still commit its tombstone and index in one atomic write.
export async function selectSyncDestination(destination, remoteIndexSha) {
  const s = localStore();
  if (!s) return true;
  return withNotesLock(async () => {
    const key = archiveKey(destination);
    const data = await s.get([TARGET_KEY, SYNC_STATE_KEY, key]);
    const previous = data[TARGET_KEY];
    if (previous === destination) return true;
    const active = data[SYNC_STATE_KEY];
    // Defer migration until the first index fetch. Do not hold the notes
    // lock during a network request or claim a legacy state on a failed GET.
    if (!previous && active?.indexSha && remoteIndexSha === undefined) return false;
    const changes = { [TARGET_KEY]: destination };
    // Older versions had no destination. Reuse their baseline only if the
    // remote index agrees. Never guess where pending deletes should go.
    if (previous || !remoteIndexSha || active?.indexSha !== remoteIndexSha) {
      if (active) changes[archiveKey(previous ?? "unassigned")] = active;
      changes[SYNC_STATE_KEY] = normalizeSyncState(data[key]);
    }
    await s.set(changes);
    return true;
  });
}

export async function loadSyncState() {
  const s = localStore();
  if (!s) return normalizeSyncState();
  const data = await s.get(SYNC_STATE_KEY);
  return normalizeSyncState(data?.[SYNC_STATE_KEY]);
}

export async function saveSyncState(state, base) {
  const s = localStore();
  const normalized = normalizeSyncState(state);
  if (!s) return normalized;
  return withNotesLock(async () => {
    // A deletion in Docs can happen during a slow GitHub round trip. Only
    // consume tombstones that this particular sync actually observed.
    if (base) {
      const { tombstones } = await loadSyncState();
      for (const [id, timestamp] of Object.entries(tombstones)) {
        if (timestamp !== base.tombstones?.[id]) normalized.tombstones[id] = timestamp;
      }
    }
    await s.set({ [SYNC_STATE_KEY]: normalized });
    return normalized;
  });
}

// Settings and different side panels can start sync independently. Serialize
// the network operations across those contexts without blocking local saves.
let fallbackQueue = Promise.resolve();
export function withSyncLock(work) {
  const locks = globalThis.navigator?.locks;
  if (locks?.request) return locks.request("proofly-notes-sync", work);
  const result = fallbackQueue.then(work, work);
  fallbackQueue = result.catch(() => {});
  return result;
}
