import { afterEach, describe, expect, it, vi } from "vitest";
import { createMockProofreader } from "./helpers/mock-proofreader.js";
import { docTitles, inLibrary, loadPage, settle } from "./helpers/page.js";
import { initSyncScheduler } from "../ui/sync-scheduler.js";
import { SYNC_SETTINGS_KEY } from "../lib/sync-settings.js";

const b64 = (text) => btoa(String.fromCharCode(...new TextEncoder().encode(text)));

const jsonResponse = (body, init = {}) =>
  new Response(JSON.stringify(body), {
    status: init.status ?? 200,
    headers: { "content-type": "application/json", ...(init.headers ?? {}) },
  });

describe("side-panel notes sync", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("points to Settings when a public repository needs approval and keeps local notes visible", async () => {
    const fetch = vi.fn(async () => jsonResponse({
      id: 42, full_name: "me/notes", private: false, visibility: "public",
    }));
    vi.stubGlobal("fetch", fetch);
    await loadPage({
      mock: createMockProofreader(),
      notes: [{ id: "local", body: "Local draft" }],
      storage: { [SYNC_SETTINGS_KEY]: { owner: "me", repo: "notes", token: "fake" } },
    });
    await settle();

    expect(fetch).toHaveBeenCalledOnce();
    expect(inLibrary()).toBe(true);
    expect(docTitles()).toEqual(["Local draft"]);
    const status = document.getElementById("syncStatusLine");
    expect(status.hidden).toBe(false);
    expect(status.textContent).toBe("Public sync paused — review in Settings");
  });

  it("pulls remote notes on a fresh machine and shows the library", async () => {
    const remoteNote = {
      id: "remote",
      body: "Remote note\nfrom GitHub",
      createdAt: 10,
      updatedAt: 20,
    };
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const u = String(url);
      if (u === "https://api.github.com/repos/me/proofly-notes") return jsonResponse({ private: true });
      if (u.includes("/contents/index.json")) {
        return jsonResponse({
          type: "file",
          sha: "index-sha",
          content: b64(JSON.stringify({
            schemaVersion: 1,
            notes: [{ id: "remote", title: "Remote note", snippet: "from GitHub", updatedAt: 20 }],
          })),
        });
      }
      if (u.includes("/contents/notes/remote.json")) {
        return jsonResponse({ type: "file", sha: "note-sha", content: b64(JSON.stringify(remoteNote)) });
      }
      throw new Error(`Unexpected fetch ${u}`);
    }));

    await loadPage({
      mock: createMockProofreader(),
      storage: {
        [SYNC_SETTINGS_KEY]: {
          owner: "me",
          repo: "proofly-notes",
          branch: "main",
          token: "github_pat_test",
        },
      },
    });
    await settle();

    expect(inLibrary()).toBe(true);
    expect(docTitles()).toEqual(["Remote note"]);
  });
});

it("refreshes only the current clean note and coalesces another pass during sync", async () => {
  let open = { id: "a", persisted: true };
  let dirty = false;
  const pending = Promise.withResolvers();
  const runSync = vi.fn().mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ changedLocal: true, pulledIds: ["b"] });
  const reloadOpenNote = vi.fn();
  const scheduler = initSyncScheduler({
    runSync, reloadOpenNote,
    getOpenNote: () => open,
    isEditorDirty: () => dirty,
    isLibraryVisible: () => false,
  });
  const first = scheduler.syncNow();
  open = { id: "b", persisted: true };
  dirty = true;
  expect(runSync.mock.calls[0][0].skipPullIds()).toEqual(["b"]);
  dirty = false;
  scheduler.syncNow();
  scheduler.syncNow();
  pending.resolve({ changedLocal: true, pulledIds: ["a"] });
  await first;
  expect(reloadOpenNote.mock.calls).toEqual([["b"]]);
  expect(runSync).toHaveBeenCalledTimes(2);
});
