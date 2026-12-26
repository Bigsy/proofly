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

const word = rule("email", "e-mail");
const phrase = rule("e-mail address", "email address");

it.each([
  [word, phrase],
  [phrase, word],
  [word, rule("Work e-mail", "Work email")],
  [word, rule("😀 Work e-mail address", "😀 Work email address")],
  [word, rule("e-mail or e-mail", "email or email")],
  [rule("work email", "work e-mail"), phrase],
  [phrase, rule("work email", "work e-mail")],
  [rule("post code", "postcode"), rule("Your postcode.", "Your post code.")],
  [rule("C++", "C plus plus"), rule("Use C plus plus!", "Use C++!")],
])("detects a whole-term reversal between %j and %j", async (first, second) => {
  await saveReplacement(first.find, first.suggest);
  await expect(saveReplacement(second.find, second.suggest)).rejects.toThrow(/loop/);
  expect(await loadReplacements()).toEqual([first]);
  expect(replacementCycles([first, second, term])).toEqual(new Set([first.find, second.find]));
});

it("does not reject ordinary overlaps, substrings or self-protected expansions", () => {
  for (const pair of [
    [rule("work email", "work e-mail"), rule("home e-mail address", "home email address")],
    [word, rule("e-mail address", "email account")],
    [word, rule("e-mail address", "Email address")],
    [word, rule("mye-mail address", "myemail address")],
    [word, rule("πe-mail", "πemail")],
    [word, rule("e-mail_2", "email_2")],
    [rule("Acme", "Acme Inc."), rule("Acme Inc. Inc.", "Acme Inc.")],
  ]) expect(replacementCycles(pair)).toEqual(new Set());
});

it("finds a word chain that restores a phrase without pausing incoming rules", () => {
  const rules = [rule("email", "eml"), rule("eml", "e-mail"), phrase, rule("mail", "eml")];
  expect(replacementCycles(rules)).toEqual(new Set(["email", "eml", phrase.find]));
});

it("checks the edited list and rejects a conflicting batch without partial writes", async () => {
  await saveReplacement(word.find, word.suggest);
  await saveReplacement(phrase.find, "contact");
  await expect(saveReplacement(phrase.find, phrase.suggest, "contact")).rejects.toThrow(/loop/);
  await removeReplacement(phrase.find);
  await expect(importReplacements([term, phrase])).rejects.toThrow(/loop/);
  expect(await loadReplacements()).toEqual([word]);
});

it("leaves the local copy intact if a phrase reversal arrives on another browser", async () => {
  await setReplacementSync(false);
  await saveReplacement(phrase.find, phrase.suggest);
  await chrome.storage.sync.set({ "customReplacement:email": "e-mail" });
  await expect(setReplacementSync(true)).rejects.toThrow(/loop/);
  expect(await loadReplacementState()).toEqual({ rules: [phrase], sync: false });
  expect(await chrome.storage.sync.get(null)).toEqual({ "customReplacement:email": "e-mail" });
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
