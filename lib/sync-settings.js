// lib/sync-settings.js — synced GitHub notes-sync settings.
// Stored as one small chrome.storage.sync item so a second signed-in Chrome can
// start syncing without another setup pass. The token is user-provided and
// scoped to one repo. Public sync requires separate, local consent.

export const SYNC_SETTINGS_KEY = "notesSyncSettings";
const PUBLIC_APPROVAL_KEY = "publicSyncApproval";

const store = () => globalThis.chrome?.storage?.sync ?? null;
const local = () => globalThis.chrome?.storage?.local;

export function normalizeSyncSettings(value) {
  if (!value || typeof value !== "object") return null;
  const token = typeof value.token === "string" ? value.token.trim() : "";
  const owner = typeof value.owner === "string" ? value.owner.trim() : "";
  const repo = typeof value.repo === "string" ? value.repo.trim() : "";
  const branch = typeof value.branch === "string" && value.branch.trim()
    ? value.branch.trim()
    : "main";
  if (!token || !owner || !repo) return null;
  const connectionId = typeof value.connectionId === "string" ? value.connectionId : "";
  return { owner, repo, branch, token, ...(connectionId ? { connectionId } : {}) };
}

// Only a connection identifier travels with settings. The matching approval
// stays in this profile and binds to GitHub's immutable repo id as well as
// the displayed destination. Recreating a repo at the same name needs consent.
export async function publicApprovalFor(settings) {
  if (!settings?.connectionId) return null;
  const stored = await local()?.get(PUBLIC_APPROVAL_KEY);
  const approval = stored?.[PUBLIC_APPROVAL_KEY];
  return approval?.connectionId === settings.connectionId
    && approval.fullName === `${settings.owner}/${settings.repo}`.toLowerCase()
    && approval.branch === settings.branch ? approval : null;
}

export async function revokePublicSync() {
  await local().remove(PUBLIC_APPROVAL_KEY);
}

// Check fresh metadata before setup, sync and recovery. Discovery results
// and the visibility when another browser connected can both be stale.
export async function validateSyncRepo(client, settings, confirmation = null) {
  const validated = await client.validate();
  const repo = validated?.repo;
  const approval = await publicApprovalFor(settings);
  if (repo?.private === true && (repo.visibility === undefined || repo.visibility === "private")) {
    if (approval) await revokePublicSync();
    if (confirmation) throw new Error("Repository visibility changed. Check the destination and try again.");
    return validated;
  }
  const fullName = `${settings.owner}/${settings.repo}`.toLowerCase();
  if (repo?.private !== false || (repo.visibility !== undefined && repo.visibility !== "public")
    || !Number.isSafeInteger(repo.id) || repo.id <= 0
    || typeof repo.full_name !== "string" || repo.full_name.toLowerCase() !== fullName) {
    throw new Error("Could not verify this repository’s visibility and identity. Check GitHub before syncing.");
  }
  const publicRepo = { id: repo.id, fullName, branch: settings.branch };
  if (confirmation) {
    if (confirmation.id !== repo.id || confirmation.fullName !== fullName || confirmation.branch !== settings.branch) {
      throw new Error("Repository changed. Check the destination and try again.");
    }
    return { ...validated, publicRepo };
  }
  if (approval?.id === repo.id) return validated;
  const error = new Error("Public repository. Sync paused. Choose Sync now in Settings to review public access.");
  error.publicRepo = publicRepo;
  throw error;
}

export async function loadSyncSettings() {
  const s = store();
  if (!s) return null;
  try {
    const data = await s.get(SYNC_SETTINGS_KEY);
    return normalizeSyncSettings(data?.[SYNC_SETTINGS_KEY]);
  } catch {
    return null;
  }
}

export async function saveSyncSettings(settings, publicRepo = null) {
  const s = store();
  if (!s) return null;
  const normalized = normalizeSyncSettings(settings);
  if (!normalized) throw new Error("Sync settings need a token, owner, and repo.");
  if (publicRepo) normalized.connectionId ||= crypto.randomUUID();
  // Saving the connection alone cannot authorize a public upload. Persist
  // consent last so a failed settings write cannot leave an active approval.
  await s.set({ [SYNC_SETTINGS_KEY]: normalized });
  if (publicRepo) {
    await local().set({ [PUBLIC_APPROVAL_KEY]: { ...publicRepo, connectionId: normalized.connectionId } });
  }
  return normalized;
}

export async function clearSyncSettings() {
  await revokePublicSync();
  await store()?.remove(SYNC_SETTINGS_KEY);
}

export function onSyncSettingsChanged(callback) {
  const onChanged = globalThis.chrome?.storage?.onChanged;
  if (!onChanged?.addListener) return () => {};
  const listener = (changes, area) => {
    if (area !== "sync" || !changes?.[SYNC_SETTINGS_KEY]) return;
    callback(normalizeSyncSettings(changes[SYNC_SETTINGS_KEY].newValue));
  };
  onChanged.addListener(listener);
  return () => onChanged.removeListener(listener);
}
