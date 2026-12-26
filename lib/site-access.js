// Trusted extension pages only. Intent and levels sync; browser grants do not.
import { ALL_SITES_PATTERN, asSiteMap, originPattern, samePattern, SITES_KEY } from "./sites.js";
import {
  DEFAULT_SITE_PREFERENCE, normalizeSitePreference, SITE_PREFERENCES_KEY, SITE_PREFERENCE_MODES,
} from "./site-preferences.js";

function isExactSite(pattern) {
  return /^https?:\/\/[^/*?#@\s]+\/\*$/.test(pattern)
    && samePattern(pattern, originPattern(pattern));
}

export function createSiteAccess({ storage, permissions }) {
  async function read() {
    const data = await storage.sync.get([SITES_KEY, SITE_PREFERENCES_KEY]);
    return {
      sites: asSiteMap(data[SITES_KEY]),
      levels: asSiteMap(data[SITE_PREFERENCES_KEY]),
    };
  }

  async function list() {
    const [{ sites, levels }, grants, broad] = await Promise.all([
      read(), permissions.getAll(), permissions.contains({ origins: [ALL_SITES_PATTERN] }),
    ]);
    const origins = grants.origins ?? [];
    const intended = Object.keys(sites).filter((key) => sites[key] && isExactSite(key));
    // Grants can outlive intent when a site was disabled in another browser.
    // Chrome can report a port-specific grant. Use the actual pattern for
    // permission checks, and the same portless level key as the page worker.
    const patterns = new Map([...intended, ...origins.filter(isExactSite)]
      .map((pattern) => [originPattern(pattern), pattern]));
    const rows = await Promise.all([...patterns.values()].sort().map(async (pattern) => ({
      pattern,
      intended: intended.some((site) => samePattern(site, pattern)),
      granted: broad || await permissions.contains({ origins: [pattern] }),
      mode: normalizeSitePreference(levels[originPattern(pattern)]),
    })));
    return { broad, rows };
  }

  async function setMode(pattern, mode) {
    if (!isExactSite(pattern) || !SITE_PREFERENCE_MODES.includes(mode)) throw new Error("Invalid site preference");
    const { sites, levels } = await read();
    if (!Object.keys(sites).some((key) => sites[key] && samePattern(key, pattern))) {
      throw new Error("This site is no longer enabled.");
    }
    const key = originPattern(pattern);
    if (mode === DEFAULT_SITE_PREFERENCE) delete levels[key];
    else levels[key] = mode;
    await storage.sync.set({ [SITE_PREFERENCES_KEY]: levels });
  }

  async function remove(pattern) {
    if (!isExactSite(pattern)) throw new Error("Invalid site");
    const [{ sites, levels }, grants] = await Promise.all([read(), permissions.getAll()]);
    for (const map of [sites, levels]) {
      for (const key of Object.keys(map)) if (samePattern(key, pattern)) delete map[key];
    }
    // Drop intent first so live tabs are torn down even under all-sites access.
    await storage.sync.set({ [SITES_KEY]: sites, [SITE_PREFERENCES_KEY]: levels });
    const origins = (grants.origins ?? []).filter((key) => samePattern(key, pattern));
    if (origins.length && !await permissions.remove({ origins })) {
      throw new Error("Site disabled. Chrome still has its permission. Try revoking access again.");
    }
  }

  function watch(refresh) {
    storage.onChanged.addListener((changes, area) => {
      if (area === "sync" && (changes[SITES_KEY] || changes[SITE_PREFERENCES_KEY])) refresh();
    });
    permissions.onAdded.addListener(refresh);
    permissions.onRemoved.addListener(refresh);
  }

  return {
    list, setMode, remove, watch,
    activate(pattern) {
      if (!isExactSite(pattern)) throw new Error("Invalid site");
      return permissions.request({ origins: [pattern] });
    },
    revokeBroad: () => permissions.remove({ origins: [ALL_SITES_PATTERN] }),
  };
}
