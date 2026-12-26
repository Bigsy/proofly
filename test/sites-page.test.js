import { afterEach, describe, expect, it, vi } from "vitest";
import optionsHtml from "../options/options.html?raw";
import { createSiteAccess } from "../lib/site-access.js";
import { ALL_SITES_PATTERN } from "../lib/sites.js";
import { initSitesPage } from "../ui/sites-page.js";
import { installChromeStorageStub } from "./helpers/chrome-storage.js";

const alpha = "https://alpha.example/*";
const beta = "https://beta.example/*";
const extra = "https://extra.example/*";

async function setup(grants = [alpha, extra]) {
  const { storage } = installChromeStorageStub({
    enabledSites: { [alpha]: true, [beta]: true, [ALL_SITES_PATTERN]: true, "https://*.test/*": true },
    sitePreferences: { [alpha]: "essentials", [beta]: "spelling" },
  });
  const origins = new Set(grants);
  const permissions = {
    getAll: async () => ({ origins: [...origins] }),
    contains: async (request) => origins.has(request.origins[0]),
    onAdded: { addListener: vi.fn() },
    onRemoved: { addListener: vi.fn() },
    request: vi.fn(async () => false),
    remove: vi.fn(async (request) => origins.delete(request.origins[0])),
  };
  document.body.innerHTML = optionsHtml.match(/<body>([\s\S]*)<\/body>/)[1];
  const $ = (id) => document.getElementById(id);
  const els = {
    controls: $("siteControls"), list: $("siteList"), search: $("siteSearch"), count: $("siteCount"),
    empty: $("siteEmpty"), broad: $("siteBroad"), retry: $("sitesRetry"), status: $("sitesStatus"),
  };
  const access = createSiteAccess({ storage, permissions });
  await initSitesPage({ els, access });
  const row = (domain) => [...els.list.children].find((li) => li.textContent.includes(domain));
  return { els, row, access, storage, permissions, origins };
}

afterEach(() => document.body.replaceChildren());

describe("Sites settings", () => {
  it("shows activation, missing grants and unused permissions without prompting", async () => {
    const { els, row, permissions } = await setup();
    expect(els.list.children).toHaveLength(3);
    expect(row("alpha").textContent).toContain("Active here");
    expect(row("beta").textContent).toContain("Needs access");
    expect(row("extra").textContent).toContain("Permission only");
    expect(row("extra").querySelector("select")).toBeNull();
    expect(permissions.request).not.toHaveBeenCalled();
    els.search.value = "BETA";
    els.search.dispatchEvent(new Event("input"));
    expect(els.list.children).toHaveLength(1);
    expect(row("beta").querySelector("select").value).toBe("spelling");
  });

  it("saves a level, responds to synced changes and clears a default override", async () => {
    const { row, storage } = await setup();
    const choose = (value) => {
      const select = row("alpha").querySelector("select");
      select.value = value;
      select.dispatchEvent(new Event("change"));
    };
    choose("developer");
    await vi.waitFor(() => expect(row("alpha").querySelector("select").disabled).toBe(false));
    await vi.waitFor(async () => expect((await storage.sync.get("sitePreferences")).sitePreferences)
      .toEqual({ [alpha]: "developer", [beta]: "spelling" }));
    await storage.sync.set({ sitePreferences: { [alpha]: "spelling", [beta]: "essentials" } });
    await vi.waitFor(() => expect(row("alpha").querySelector("select").value).toBe("spelling"));
    choose("all");
    await vi.waitFor(async () => expect((await storage.sync.get("sitePreferences")).sitePreferences)
      .toEqual({ [beta]: "essentials" }));
  });

  it("requests only the clicked origin, leaves denied intent intact, and responds to grants", async () => {
    const { row, permissions, origins, els, storage } = await setup();
    row("beta").querySelector("button").click();
    expect(permissions.request).toHaveBeenCalledWith({ origins: [beta] });
    await vi.waitFor(() => expect(els.status.textContent).toContain("not granted"));
    expect(storage.sync.set).not.toHaveBeenCalled();
    origins.add(beta);
    await permissions.onAdded.addListener.mock.calls[0][0]();
    expect(row("beta").textContent).toContain("Active here");
  });

  it("requires confirmation, clears intent and level before revoking only that grant", async () => {
    const { row, permissions, storage } = await setup();
    const button = row("alpha").querySelector("button");
    button.click();
    expect(storage.sync.set).not.toHaveBeenCalled();
    button.click();
    await vi.waitFor(() => expect(row("alpha")).toBeUndefined());
    expect(permissions.remove).toHaveBeenCalledWith({ origins: [alpha] });
    expect(storage.sync.set.mock.invocationCallOrder[0]).toBeLessThan(permissions.remove.mock.invocationCallOrder[0]);
    const saved = await storage.sync.get(null);
    expect(saved.enabledSites[alpha]).toBeUndefined();
    expect(saved.enabledSites[beta]).toBe(true);
    expect(saved.sitePreferences).toEqual({ [beta]: "spelling" });
  });

  it("uses a port-specific grant for access and a portless key for levels", async () => {
    const grant = "https://alpha.example:4000/*";
    const { access, permissions, storage } = await setup([grant]);
    const { rows } = await access.list();
    expect(rows).toContainEqual({ pattern: grant, mode: "essentials", granted: true, intended: true });
    await access.setMode(grant, "spelling");
    expect((await storage.sync.get("sitePreferences")).sitePreferences[alpha]).toBe("spelling");
    await access.remove(grant);
    expect(permissions.remove).toHaveBeenCalledWith({ origins: [grant] });
  });

  it("keeps broad access separate from site removal and ignores wildcard intent", async () => {
    const { els, permissions, row } = await setup([ALL_SITES_PATTERN]);
    expect(els.list.children).toHaveLength(2);
    expect(els.broad.hidden).toBe(false);
    const button = row("alpha").querySelector("button");
    button.click();
    button.click();
    await vi.waitFor(() => expect(row("alpha")).toBeUndefined());
    expect(permissions.remove).not.toHaveBeenCalled();
    expect(row("beta").textContent).toContain("Active here");
    const revoke = els.broad.querySelector("button");
    revoke.click();
    revoke.click();
    await vi.waitFor(() => expect(row("beta").textContent).toContain("Needs access"));
    expect(permissions.remove).toHaveBeenCalledWith({ origins: [ALL_SITES_PATTERN] });
  });

  it("leaves the grant intact on a failed storage write and supports retry", async () => {
    const { row, permissions, storage, els } = await setup();
    storage.sync.set.mockRejectedValueOnce(new Error("quota"));
    const button = row("alpha").querySelector("button");
    button.click();
    button.click();
    await vi.waitFor(() => expect(els.status.textContent).toContain("quota"));
    expect(permissions.remove).not.toHaveBeenCalled();
    expect(row("alpha").textContent).toContain("Active here");
  });
});
