import { afterEach, describe, expect, it, vi } from "vitest";
import optionsHtml from "../options/options.html?raw";
import { inspectSyncRecovery, recoverNotesSync, runSync } from "../lib/notes-sync.js";
import { enableGitHubWeirpackSync, runWeirpackSync } from "../lib/weirpack-sync.js";
import {
  clearSyncSettings, loadSyncSettings, publicApprovalFor, saveSyncSettings,
  SYNC_SETTINGS_KEY, validateSyncRepo,
} from "../lib/sync-settings.js";
import { installChromeStorageStub } from "./helpers/chrome-storage.js";

const settings = { owner: "Me", repo: "notes", token: "fake", branch: "main" };
const repo = { id: 42, full_name: "Me/notes", visibility: "public", private: false };
const client = (metadata = repo) => ({
  validate: vi.fn(async () => ({ repo: metadata })),
  getFile: vi.fn(),
  putFile: vi.fn(),
});
const confirmation = { id: repo.id, fullName: "me/notes", branch: "main" };

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("public repository approval", () => {
  it("checks again when a previously private destination becomes public", async () => {
    installChromeStorageStub();
    const api = client();
    api.validate.mockResolvedValueOnce({ repo: { private: true } });
    api.putFile.mockResolvedValue({ sha: "index" });
    await runSync({ settings, client: api });
    expect(api.putFile).toHaveBeenCalledOnce();
    await expect(runSync({ settings, client: api })).rejects.toMatchObject({ publicRepo: confirmation });
    expect(api.getFile).toHaveBeenCalledOnce();
    expect(api.putFile).toHaveBeenCalledOnce();
  });

  it("checks visibility after taking a recovery backup and before writing", async () => {
    installChromeStorageStub();
    const api = client();
    api.validate.mockResolvedValueOnce({ repo: { private: true } });
    await expect(recoverNotesSync("local", { settings, client: api }))
      .rejects.toMatchObject({ publicRepo: confirmation });
    expect(api.getFile).toHaveBeenCalledOnce();
    expect(api.putFile).not.toHaveBeenCalled();
  });

  it.each([
    ["notes", runSync],
    ["recovery preview", inspectSyncRecovery],
    ["recovery", (deps) => recoverNotesSync("local", deps)],
    ["Weirpacks", runWeirpackSync],
    ["Weirpack migration", enableGitHubWeirpackSync],
  ])("blocks %s before accessing contents or moving local data", async (_, run) => {
    installChromeStorageStub();
    const api = client();
    const replaceLocal = vi.fn();
    await expect(run({ settings, client: api, forceEnabled: true, replaceLocal }))
      .rejects.toMatchObject({ publicRepo: confirmation });
    expect(api.getFile).not.toHaveBeenCalled();
    expect(api.putFile).not.toHaveBeenCalled();
    expect(replaceLocal).not.toHaveBeenCalled();
  });

  it.each([null, {}, { private: "true" }, { ...repo, id: null }, { ...repo, visibility: "internal" },
    { ...repo, private: true }, { ...repo, full_name: "someone/else" }])(
    "refuses unverified metadata %j even with confirmation", async (metadata) => {
      await expect(validateSyncRepo(client(metadata), settings, confirmation)).rejects.toThrow(/verify/);
    },
  );

  it("keeps approval local and scoped to the connection, branch and repo identity", async () => {
    const { storage } = installChromeStorageStub();
    const saved = await saveSyncSettings({ ...settings, syncCredentials: true }, confirmation);
    expect(await loadSyncSettings()).toEqual(saved);
    await expect(validateSyncRepo(client(), saved)).resolves.toMatchObject({ repo });
    for (const change of [{ connectionId: "other" }, { branch: "other" }]) {
      await expect(validateSyncRepo(client(), { ...saved, ...change })).rejects.toThrow(/paused/);
    }
    await expect(validateSyncRepo(client({ ...repo, id: 43 }), saved)).rejects.toThrow(/paused/);
    installChromeStorageStub(await storage.sync.get(null));
    await expect(validateSyncRepo(client(), await loadSyncSettings())).rejects.toThrow(/paused/);
  });

  it("forgets approval after observing private visibility or disconnecting", async () => {
    installChromeStorageStub();
    const saved = await saveSyncSettings(settings, confirmation);
    await validateSyncRepo(client({ private: true }), saved);
    await expect(validateSyncRepo(client(), saved)).rejects.toThrow(/paused/);
    await saveSyncSettings(saved, confirmation);
    await clearSyncSettings();
    expect(await publicApprovalFor(saved)).toBeNull();
    expect(await loadSyncSettings()).toBeNull();
  });

  it("does not authorize uploads when saving the connection fails", async () => {
    const { storage } = installChromeStorageStub();
    storage.sync.set.mockRejectedValueOnce(new Error("quota exceeded"));
    const configured = { ...settings, connectionId: "existing", syncCredentials: true };
    await expect(saveSyncSettings(configured, confirmation)).rejects.toThrow(/quota/);
    await expect(validateSyncRepo(client(), configured)).rejects.toThrow(/paused/);
  });
});

const byId = (id) => document.getElementById(id);
async function type(id, value) {
  byId(id).value = value;
  byId(id).dispatchEvent(new Event("input", { bubbles: true }));
  await vi.advanceTimersByTimeAsync(250);
}

async function openSettings({ connected = false, repos = [repo] } = {}) {
  vi.useFakeTimers();
  installChromeStorageStub(connected ? { [SYNC_SETTINGS_KEY]: settings } : {});
  document.body.innerHTML = optionsHtml.match(/<body>([\s\S]*)<\/body>/)[1];
  const api = { metadata: repo, contents: [] };
  vi.stubGlobal("fetch", vi.fn(async (url, options) => {
    const path = new URL(url).pathname;
    if (path === "/user/repos") return Response.json(repos);
    if (path === "/repos/Me/notes") return Response.json(api.metadata);
    api.contents.push([path, options.method ?? "GET"]);
    return options.method === "PUT"
      ? Response.json({ content: { sha: "new" } })
      : Response.json({}, { status: 404 });
  }));
  vi.resetModules();
  await import("../options/options.js");
  await vi.advanceTimersByTimeAsync(0);
  if (!connected) await type("syncToken", settings.token);
  return api;
}

describe("Settings public repository warning", () => {
  it("keeps new tokens local unless the user shares them and supports moving them back", async () => {
    await openSettings();
    const toggle = byId("syncCredentials");
    expect(toggle.checked).toBe(false);
    expect(toggle.disabled).toBe(true);
    await type("publicSyncInput", "me/notes");
    byId("confirmPublicSync").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(chrome.storage.sync.set).not.toHaveBeenCalled();
    expect((await loadSyncSettings()).syncCredentials).toBe(false);
    expect(toggle.disabled).toBe(false);
    toggle.click();
    await vi.advanceTimersByTimeAsync(0);
    expect((await loadSyncSettings()).syncCredentials).toBe(true);
    expect(toggle.checked).toBe(true);
    expect(byId("publicSyncActive").hidden).toBe(false);
    toggle.click();
    await vi.advanceTimersByTimeAsync(0);
    expect((await loadSyncSettings()).syncCredentials).toBe(false);
    expect(await chrome.storage.sync.get(SYNC_SETTINGS_KEY)).toEqual({});
    expect(toggle.checked).toBe(false);
  });

  it("keeps an existing shared token enabled and reports a failed move", async () => {
    await openSettings({ connected: true });
    const toggle = byId("syncCredentials");
    expect(toggle.checked).toBe(true);
    chrome.storage.local.set.mockRejectedValueOnce(new Error("quota"));
    toggle.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(toggle.checked).toBe(true);
    expect(byId("syncStatus").textContent).toContain("Could not move credentials");
  });

  it("never connects from a pasted token or mistyped name and lets the user cancel", async () => {
    const api = await openSettings();
    expect(byId("publicSyncWarning").hidden).toBe(false);
    expect(byId("publicSyncTarget").textContent).toBe("me/notes (main)");
    await type("publicSyncInput", "notes");
    expect(byId("confirmPublicSync").disabled).toBe(true);
    byId("cancelPublicSync").click();
    expect(byId("publicSyncWarning").hidden).toBe(true);
    expect(byId("syncToken").value).toBe("");
    expect(await loadSyncSettings()).toBeNull();
    expect(api.contents).toEqual([]);
  });

  it("checks the destination again after selecting a repo and typing its name", async () => {
    const api = await openSettings({ repos: [repo, { full_name: "Me/other", private: true }] });
    const select = byId("syncRepo");
    expect(select.value).toBe("");
    select.value = repo.full_name;
    select.dispatchEvent(new Event("change"));
    await vi.advanceTimersByTimeAsync(0);
    await type("publicSyncInput", "me/notes");
    api.metadata = { ...repo, id: 43 };
    byId("confirmPublicSync").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(byId("syncStatus").textContent).toContain("Repository changed");
    expect(await loadSyncSettings()).toBeNull();
    expect(api.contents).toEqual([]);
  });

  it.each([false, true])("requires a separate click and supports revocation (connected %s)", async (connected) => {
    const api = await openSettings({ connected });
    if (connected) {
      byId("syncNowBtn").click();
      await vi.advanceTimersByTimeAsync(0);
    }
    await type("publicSyncInput", "me/notes");
    expect(api.contents).toEqual([]);
    expect(byId("confirmPublicSync").disabled).toBe(false);
    byId("confirmPublicSync").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.contents).toContainEqual(["/repos/Me/notes/contents/index.json", "PUT"]);
    expect(byId("publicSyncActive").hidden).toBe(false);
    expect(byId("publicSyncWarning").hidden).toBe(true);
    byId("revokePublicSync").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(byId("publicSyncActive").hidden).toBe(true);
    api.contents.length = 0;
    byId("syncNowBtn").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(api.contents).toEqual([]);
    expect(byId("publicSyncWarning").hidden).toBe(false);
  });
});
