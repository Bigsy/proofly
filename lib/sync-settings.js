// New GitHub connections stay local unless the user opts into Chrome sync.
// Existing synced records keep working. The storage area determines the mode,
// so a stored flag can never promote a local token to sync storage.

export const SYNC_SETTINGS_KEY = "notesSyncSettings";
const PUBLIC_APPROVAL_KEY = "publicSyncApproval";

const store = () => globalThis.chrome?.storage?.sync ?? null;
const local = () => globalThis.chrome?.storage?.local;

// A GitHub branch owns its own history. Token rotation and changes to the
// credential storage area do not change the destination.
export function syncDestination(settings, repo) {
  return JSON.stringify([
    settings.owner.toLowerCase(), settings.repo.toLowerCase(), settings.branch || "main", repo?.id ?? null,
  ]);
}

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

// A local connection always takes precedence. A local null is an explicit
// disconnect: do not fall through to another profile's saved credentials.
async function readConnection() {
  const data = await local().get(SYNC_SETTINGS_KEY);
  const syncCredentials = !Object.hasOwn(data, SYNC_SETTINGS_KEY);
  const record = syncCredentials ? await store().get(SYNC_SETTINGS_KEY) : data;
  const settings = normalizeSyncSettings(record[SYNC_SETTINGS_KEY]);
  return settings && { ...settings, syncCredentials };
}

export async function loadSyncSettings() {
  try {
    return await readConnection();
  } catch {
    return null;
  }
}

export async function saveSyncSettings(settings, publicRepo = null) {
  const normalized = normalizeSyncSettings(settings);
  if (!normalized) throw new Error("Sync settings need a token, owner, and repo.");
  const syncCredentials = settings.syncCredentials === true;
  if (syncCredentials) {
    const shared = (await store().get(SYNC_SETTINGS_KEY))[SYNC_SETTINGS_KEY];
    if (shared && !sameConnection(normalizeSyncSettings(shared), normalized)) {
      throw new Error("Another GitHub connection already uses Chrome sync.");
    }
  }
  if (publicRepo) normalized.connectionId ||= crypto.randomUUID();
  if (syncCredentials) {
    await store().set({ [SYNC_SETTINGS_KEY]: normalized });
    await local().remove(SYNC_SETTINGS_KEY);
  } else {
    await local().set({ [SYNC_SETTINGS_KEY]: normalized });
  }
  // Approval stays local in both modes, even when Chrome sync is enabled.
  if (publicRepo) {
    await local().set({ [PUBLIC_APPROVAL_KEY]: { ...publicRepo, connectionId: normalized.connectionId } });
  }
  return { ...normalized, syncCredentials };
}

function sameConnection(a, b) {
  return a && b && a.owner === b.owner && a.repo === b.repo && a.branch === b.branch
    && a.token === b.token && a.connectionId === b.connectionId;
}

// Keep the working credentials until the destination accepts the copy.
// If removing the old record fails, roll back the new copy and report it.
export async function setCredentialSync(settings, enabled) {
  const current = await readConnection();
  if (!sameConnection(current, settings)) throw new Error("The GitHub connection changed. Reopen Settings.");
  if (current.syncCredentials === enabled) return current;
  const source = enabled ? local() : store();
  const destination = enabled ? store() : local();
  const previous = (await destination.get(SYNC_SETTINGS_KEY))[SYNC_SETTINGS_KEY];
  if (previous && !sameConnection(normalizeSyncSettings(previous), current)) {
    throw new Error("Another GitHub connection already uses Chrome sync.");
  }
  await destination.set({ [SYNC_SETTINGS_KEY]: normalizeSyncSettings(current) });
  try {
    await source.remove(SYNC_SETTINGS_KEY);
  } catch (error) {
    if (!previous) await destination.remove(SYNC_SETTINGS_KEY);
    throw error;
  }
  return { ...current, syncCredentials: enabled };
}

export async function clearSyncSettings() {
  const current = await readConnection();
  await revokePublicSync();
  if (current?.syncCredentials) await store().remove(SYNC_SETTINGS_KEY);
  else await local().set({ [SYNC_SETTINGS_KEY]: null });
}

export function onSyncSettingsChanged(callback) {
  const onChanged = globalThis.chrome?.storage?.onChanged;
  if (!onChanged?.addListener) return () => {};
  let revision = 0;
  const listener = async (changes, area) => {
    if (!["sync", "local"].includes(area) || !changes?.[SYNC_SETTINGS_KEY]) return;
    const captured = ++revision;
    const settings = await loadSyncSettings();
    if (captured === revision) callback(settings);
  };
  onChanged.addListener(listener);
  return () => {
    revision++;
    onChanged.removeListener(listener);
  };
}
