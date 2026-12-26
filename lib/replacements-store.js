// Trusted extension contexts only. Each synced source has its own key.
// A browser-local snapshot (even an empty one) means sync is switched off.
import { replacementCycles, validReplacement } from "./replacements.js";

const PREFIX = "customReplacement:";
const LOCAL = "localReplacements";
export const replacementsChanged = (changes, area) => area === "local"
  ? Object.hasOwn(changes, LOCAL)
  : area === "sync" && Object.keys(changes).some((key) => key.startsWith(PREFIX));

let queue = Promise.resolve();
function mutate(work) {
  const locks = globalThis.navigator?.locks;
  if (locks?.request) return locks.request("proofly-replacements", work);
  const result = queue.then(work, work);
  queue = result.catch(() => {});
  return result;
}

async function localRules() {
  const data = await chrome.storage.local.get(LOCAL);
  if (!Object.hasOwn(data, LOCAL)) return null;
  const rules = data[LOCAL];
  if (!Array.isArray(rules) || rules.some((rule) => !validReplacement(rule?.find, rule?.suggest))) {
    throw new Error("Could not read local replacement rules.");
  }
  return rules;
}

async function syncedRules() {
  const values = await chrome.storage.sync.get(null);
  const rules = [];
  for (const [key, suggest] of Object.entries(values)) {
    if (!key.startsWith(PREFIX)) continue;
    const find = key.slice(PREFIX.length);
    if (validReplacement(find, suggest)) rules.push({ find, suggest });
  }
  return rules;
}

export async function loadReplacementState() {
  const local = await localRules();
  const rules = local ?? await syncedRules();
  return { sync: local === null, rules: rules.sort((a, b) => a.find.localeCompare(b.find)) };
}

export async function loadReplacements() {
  return (await loadReplacementState()).rules;
}

function checkCycles(rules, changed) {
  const paused = replacementCycles(rules);
  for (const { find } of changed) {
    if (paused.has(find)) throw new Error(`“${find}” would create a replacement loop. Change one of the rules.`);
  }
}

function asItems(rules) {
  return Object.fromEntries(rules.map(({ find, suggest }) => [PREFIX + find, suggest]));
}

export function saveReplacement(find, suggest, expected) {
  return mutate(async () => {
    if (!validReplacement(find, suggest)) throw new Error("Invalid replacement.");
    const { rules, sync } = await loadReplacementState();
    const existing = rules.find((rule) => rule.find === find);
    if (expected !== undefined && (existing?.suggest ?? null) !== expected) {
      throw new Error("This rule changed elsewhere. Check the list and try again.");
    }
    const next = [...rules.filter((rule) => rule.find !== find), { find, suggest }];
    checkCycles(next, [{ find }]);
    if (sync) await chrome.storage.sync.set({ [PREFIX + find]: suggest });
    else await chrome.storage.local.set({ [LOCAL]: next });
  });
}

export function removeReplacement(find) {
  return mutate(async () => {
    const local = await localRules();
    if (local === null) await chrome.storage.sync.remove(PREFIX + find);
    else await chrome.storage.local.set({ [LOCAL]: local.filter((rule) => rule.find !== find) });
  });
}

// Check the entire import before writing. Never overwrite a different
// preference for the same wording, including one from another browser.
async function merge(rules, additions, sync) {
  const known = new Map(rules.map(({ find, suggest }) => [find, suggest]));
  const fresh = [];
  for (const { find, suggest } of additions) {
    if (!validReplacement(find, suggest)) throw new Error("Invalid replacement.");
    if (known.get(find) === suggest) continue;
    if (known.has(find)) throw new Error(`“${find}” has two suggestions. Resolve the conflict before merging.`);
    known.set(find, suggest);
    fresh.push({ find, suggest });
  }
  if (fresh.length) {
    const combined = [...rules, ...fresh];
    checkCycles(combined, fresh);
    if (sync) await chrome.storage.sync.set(asItems(fresh));
    else await chrome.storage.local.set({ [LOCAL]: combined });
  }
  return { added: fresh.length, skipped: additions.length - fresh.length };
}

export function importReplacements(additions) {
  return mutate(async () => {
    const { rules, sync } = await loadReplacementState();
    return merge(rules, additions, sync);
  });
}

export function setReplacementSync(enabled) {
  return mutate(async () => {
    const local = await localRules();
    if (enabled === (local === null)) return;
    const synced = await syncedRules();
    if (!enabled) {
      await chrome.storage.local.set({ [LOCAL]: synced });
      return;
    }
    await merge(synced, local, true);
    // A failed merge leaves the complete local snapshot active and retryable.
    await chrome.storage.local.remove(LOCAL);
  });
}

export function onReplacementsChanged(callback) {
  const listener = (changes, area) => {
    if (replacementsChanged(changes, area)) callback();
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
