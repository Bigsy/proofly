import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  clearSyncSettings, loadSyncSettings, onSyncSettingsChanged, publicApprovalFor,
  saveSyncSettings, setCredentialSync, SYNC_SETTINGS_KEY as key,
} from "../lib/sync-settings.js";
import { installChromeStorageStub } from "./helpers/chrome-storage.js";

const connection = { owner: "me", repo: "notes", branch: "main", token: "test-only" };
const approval = { id: 42, fullName: "me/notes", branch: "main" };

describe("GitHub credential storage", () => {
  beforeEach(() => installChromeStorageStub());

  it("stores new connections locally and never writes their token to sync", async () => {
    const saved = await saveSyncSettings(connection);
    expect(saved).toEqual({ ...connection, syncCredentials: false });
    expect(await chrome.storage.local.get(key)).toEqual({ [key]: connection });
    expect(await loadSyncSettings()).toEqual(saved);
    await clearSyncSettings();
    expect(await loadSyncSettings()).toBeNull();
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();
    expect(chrome.storage.sync.remove).not.toHaveBeenCalled();
  });

  it("recognises existing synced credentials without rewriting them", async () => {
    const { storage } = installChromeStorageStub({ [key]: connection });
    expect(await loadSyncSettings()).toEqual({ ...connection, syncCredentials: true });
    expect(storage.sync.set).not.toHaveBeenCalled();
    expect(storage.local.set).not.toHaveBeenCalled();
    await clearSyncSettings();
    expect(await storage.sync.get(key)).toEqual({});
  });

  it("moves credentials in both directions and keeps public approval local", async () => {
    const saved = await saveSyncSettings(connection, approval);
    const shared = await setCredentialSync(saved, true);
    expect(shared.syncCredentials).toBe(true);
    expect(await chrome.storage.local.get(key)).toEqual({});
    expect(await chrome.storage.sync.get(null)).toEqual({
      [key]: { ...connection, connectionId: saved.connectionId },
    });
    expect(await publicApprovalFor(shared)).toMatchObject(approval);
    const restored = await setCredentialSync(shared, false);
    expect(restored).toEqual(saved);
    expect(await loadSyncSettings()).toEqual(saved);
    expect(await chrome.storage.sync.get(key)).toEqual({});
    expect(await publicApprovalFor(restored)).toMatchObject(approval);
    await clearSyncSettings();
    expect(await publicApprovalFor(restored)).toBeNull();
  });

  it("keeps another browser's connection separate even after local disconnect", async () => {
    const saved = await saveSyncSettings(connection);
    const other = { ...connection, repo: "other", token: "different" };
    const changed = vi.fn();
    const stop = onSyncSettingsChanged(changed);
    await chrome.storage.sync.set({ [key]: other });
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith(saved));
    await expect(setCredentialSync(saved, true)).rejects.toThrow(/another github connection/i);
    await clearSyncSettings();
    expect(await loadSyncSettings()).toBeNull();
    await expect(saveSyncSettings({ ...connection, syncCredentials: true })).rejects.toThrow(/another github connection/i);
    expect(await chrome.storage.sync.get(key)).toEqual({ [key]: other });
    stop();
    expect(chrome.storage.onChanged.listenerCount()).toBe(0);
  });

  it.each([true, false])("preserves original credentials when a move to sync=%s fails", async (enable) => {
    const saved = await saveSyncSettings({ ...connection, syncCredentials: !enable });
    const source = enable ? chrome.storage.local : chrome.storage.sync;
    const destination = enable ? chrome.storage.sync : chrome.storage.local;
    destination.set.mockRejectedValueOnce(new Error("quota"));
    await expect(setCredentialSync(saved, enable)).rejects.toThrow("quota");
    expect(await loadSyncSettings()).toEqual(saved);
    source.remove.mockRejectedValueOnce(new Error("unavailable"));
    await expect(setCredentialSync(saved, enable)).rejects.toThrow("unavailable");
    expect(await loadSyncSettings()).toEqual(saved);
    expect(await destination.get(key)).toEqual({});
  });

  it("does not fall back to synced credentials on a local storage error", async () => {
    const { storage } = installChromeStorageStub({ [key]: connection });
    storage.local.get.mockRejectedValueOnce(new Error("unavailable"));
    expect(await loadSyncSettings()).toBeNull();
    expect(storage.sync.get).not.toHaveBeenCalled();
  });
});
