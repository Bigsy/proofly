// Trusted extension contexts only. A key per source lets unrelated additions
// and removals sync independently without a whole-list read/modify/write.
import { validReplacement } from "./replacements.js";

const PREFIX = "customReplacement:";
export const replacementsChanged = (changes, area) => area === "sync"
  && Object.keys(changes).some((key) => key.startsWith(PREFIX));

export async function loadReplacements() {
  const values = await chrome.storage.sync.get(null);
  const rules = [];
  for (const [key, suggest] of Object.entries(values)) {
    if (!key.startsWith(PREFIX)) continue;
    const find = key.slice(PREFIX.length);
    if (validReplacement(find, suggest)) rules.push({ find, suggest });
  }
  return rules.sort((a, b) => a.find.localeCompare(b.find));
}

export async function saveReplacement(find, suggest) {
  if (!validReplacement(find, suggest)) throw new Error("Invalid replacement");
  await chrome.storage.sync.set({ [PREFIX + find]: suggest });
}

export async function removeReplacement(find) {
  await chrome.storage.sync.remove(PREFIX + find);
}

export function onReplacementsChanged(callback) {
  const listener = (changes, area) => {
    if (replacementsChanged(changes, area)) callback();
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
