// Sync progress is shared by automatic sync and explicit recovery.
import { SYNC_STATE_KEY, withNotesLock } from "./notes-store.js";
import { normalizeSyncState } from "./notes-sync-plan.js";

const localStore = () => globalThis.chrome?.storage?.local ?? null;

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
export function withSyncLock(work) {
  const locks = globalThis.navigator?.locks;
  return locks?.request ? locks.request("proofly-notes-sync", work) : work();
}
