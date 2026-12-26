import { beforeEach, expect, it } from "vitest";
import { installChromeStorageStub } from "./helpers/chrome-storage.js";
import {
  importReplacements, loadReplacementState, loadReplacements, removeReplacement,
  saveReplacement, setReplacementSync,
} from "../lib/replacements-store.js";
import {
  parseReplacementFile, replacementCycles, serializeReplacements, withReplacements,
} from "../lib/replacements.js";

const term = { find: "Github", suggest: "GitHub" };
const rule = (find, suggest) => ({ find, suggest });
beforeEach(() => installChromeStorageStub());

it("rejects indirect cycles and pauses just the affected rules if synced independently", async () => {
  const chain = [rule("a", "b"), rule("b", "c")];
  await importReplacements(chain);
  await expect(saveReplacement("c", "a")).rejects.toThrow(/loop/);
  const combined = [rule("lead", "a"), ...chain, rule("c", "a"), term];
  expect(replacementCycles(combined)).toEqual(new Set(["a", "b", "c"]));
  expect(withReplacements("a b c Github", [], combined).map((c) => c.correction)).toEqual(["GitHub"]);
});

it("transfers only replacement pairs, skips exact duplicates and validates before writing", async () => {
  const json = serializeReplacements([{ ...term, extra: "secret" }, rule("C++", "C plus plus")]);
  expect(json).not.toContain("secret");
  const parsed = parseReplacementFile(json);
  await saveReplacement(term.find, term.suggest);
  expect(await importReplacements(parsed)).toEqual({ added: 1, skipped: 1 });
  const before = await loadReplacements();
  await expect(importReplacements([rule("a", "b"), rule("Github", "Github Inc.")])).rejects.toThrow(/conflict/);
  await expect(importReplacements([rule("a", "b"), rule("b", "a")])).rejects.toThrow(/loop/);
  expect(await loadReplacements()).toEqual(before);
});

it.each(["{", "null", "[]", '{"schemaVersion":2,"replacements":[]}',
  '{"schemaVersion":1,"replacements":[{"find":"a","suggest":"a"}]}'])(
  "rejects invalid imports %s", (text) => expect(() => parseReplacementFile(text)).toThrow(),
);

it("keeps a local snapshot independent, including when empty, and merges additions on re-enable", async () => {
  await saveReplacement(term.find, term.suggest);
  await setReplacementSync(false);
  await removeReplacement(term.find);
  expect(await loadReplacementState()).toEqual({ sync: false, rules: [] });
  await saveReplacement("local", "only");
  expect(await chrome.storage.sync.get(null)).toEqual({ "customReplacement:Github": "GitHub" });
  await chrome.storage.sync.set({ "customReplacement:remote": "elsewhere" });
  expect(await loadReplacements()).toEqual([rule("local", "only")]);
  await setReplacementSync(true);
  expect((await loadReplacements()).map((r) => r.find).sort()).toEqual(["Github", "local", "remote"]);
});

it("leaves local rules active when merging would overwrite a synced preference or exceed quota", async () => {
  await setReplacementSync(false);
  await saveReplacement("some", "local");
  await chrome.storage.sync.set({ "customReplacement:some": "remote" });
  await expect(setReplacementSync(true)).rejects.toThrow(/conflict/);
  await chrome.storage.sync.remove("customReplacement:some");
  chrome.storage.sync.set.mockRejectedValueOnce(new Error("quota"));
  await expect(setReplacementSync(true)).rejects.toThrow(/quota/);
  expect(await loadReplacementState()).toEqual({ sync: false, rules: [rule("some", "local")] });
});
