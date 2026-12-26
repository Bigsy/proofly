// Per-site proofreading modes. The map is synced as user preference metadata,
// separate from the enabled-site intent and never exposed to page contexts.

export const SITE_PREFERENCES_KEY = "sitePreferences";
export const SITE_PREFERENCE_MODES = Object.freeze(["all", "essentials", "spelling", "developer"]);
export const DEFAULT_SITE_PREFERENCE = "all";

export function normalizeSitePreference(value) {
  return SITE_PREFERENCE_MODES.includes(value) ? value : DEFAULT_SITE_PREFERENCE;
}

export function normalizeSitePreferences(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([pattern, mode]) => /^https?:\/\/[^/*]+\/\*$/.test(pattern)
      && SITE_PREFERENCE_MODES.includes(mode)));
}

const FILTERS = {
  spelling: new Set(["spelling"]),
  essentials: new Set(["spelling", "grammar", "punctuation"]),
};

// Apply preferences after Harper's overlap handling. Keep every field on
// surviving corrections, including the exact source rule and alternatives.
export function filterSiteCorrections(response, mode) {
  const allowed = FILTERS[normalizeSitePreference(mode)];
  if (!allowed || !Array.isArray(response.corrections)) return response;
  return {
    ...response,
    corrections: response.corrections.filter(({ types, type }) => {
      const kinds = Array.isArray(types) && types.length ? types : type ? [type] : [];
      return !kinds.length || kinds.some((kind) => allowed.has(String(kind).toLowerCase()));
    }),
  };
}
