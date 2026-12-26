import { afterEach, expect, it, vi } from "vitest";
import { applyCorrections, isEligible } from "../lib/dictionary.js";
import { developerView } from "../lib/developer-mode.js";
import {
  CUSTOM_REPLACEMENT, MAX_FIND, prioritizeReplacements, validReplacement, withReplacements,
} from "../lib/replacements.js";
import {
  loadReplacements, removeReplacement, saveReplacement, setReplacementSync,
} from "../lib/replacements-store.js";
import {
  createDocumentProofreadWindows, DOCUMENT_WINDOW_OVERLAP_CODE_UNITS, mergeWindowCorrections,
} from "../page/content/proofread-window.js";
import { installChromeStorageStub } from "./helpers/chrome-storage.js";
import { loadBackgroundWorker, makeChromeWorkerStub } from "./helpers/background-worker.js";
import { PAGE_REPLACEMENTS_CHANGED } from "../lib/storage-broker.js";

const github = { find: "Github", suggest: "GitHub" };
const alot = { find: "alot", suggest: "a lot" };
const matches = (text, rules, raw = []) => prioritizeReplacements(text, withReplacements(text, raw, rules));
afterEach(() => {
  delete globalThis.chrome;
  vi.unstubAllGlobals();
});

it("matches exact whole terms, preserves UTF-16 offsets and treats punctuation literally", () => {
  const text = "😀 Github, Github! Github2 my_Github github éGithub Githubπ Github́ alot C++.";
  const fixes = matches(text, [github, alot, { find: "C++", suggest: "$&" }]);
  expect(fixes[0]).toMatchObject({ startIndex: 3, endIndex: 9, source: CUSTOM_REPLACEMENT });
  expect(fixes.every((c) => !c.rule && !isEligible(text, c))).toBe(true);
  expect(applyCorrections(text, fixes))
    .toBe("😀 GitHub, GitHub! Github2 my_Github github éGithub Githubπ Github́ a lot $&.");
});

it("prefers the longest custom phrase over competing fixes or advice, preserving unrelated lints", () => {
  const text = "Use Github Pages alot.";
  const unrelated = { startIndex: 0, endIndex: 3, correction: "Try", rule: "Other" };
  const result = matches(text, [
    github, { find: "Github Pages", suggest: "the site" }, { find: "Pages alot", suggest: "something" }, alot,
  ], [
    unrelated, { startIndex: 0, endIndex: 16, correction: null },
    { startIndex: 4, endIndex: 10, correction: "GitHub" },
    { startIndex: 16, endIndex: 16, correction: "," },
  ]);
  expect(result[0]).toBe(unrelated);
  expect(result).toHaveLength(3);
  expect(applyCorrections(text, result)).toBe("Try the site a lot.");
});

it("respects preferred spelling in context and avoids repeating an expansion", () => {
  const text = "Acme Inc. uses Proofly. Acme uses Proofly.";
  const rules = [{ find: "Acme", suggest: "Acme Inc." }, { find: "PL", suggest: "Proofly" }];
  const spelling = { startIndex: 15, endIndex: 22, correction: "Proof's", types: ["spelling"] };
  const grammar = { ...spelling, types: ["grammar"] };
  const result = matches(text, rules, [spelling, grammar]);
  expect(result).not.toContain(spelling);
  expect(result).toContain(grammar);
  expect(matches(text, rules).map((c) => c.startIndex)).toEqual([24]);
});

it("only applies to visible prose in Developer mode", () => {
  const text = "See `Github` [Github](docs/Github.md) and ~/Github or $Github.";
  const view = developerView(text);
  const fixes = prioritizeReplacements(text, withReplacements(view.text, [], [github]).filter(view.allows));
  expect(applyCorrections(text, fixes)).toBe(text.replace("[Github]", "[GitHub]"));
});

it("never alternates a phrase on repeated Apply all and keeps other suggestions", () => {
  const rules = [github, { find: "email", suggest: "e-mail" },
    { find: "e-mail address", suggest: "email address" }];
  for (const address of ["email address", "e-mail address"]) {
    const text = `Github uses my ${address}. It is wierd.`;
    const startIndex = text.indexOf("wierd");
    const spelling = { startIndex, endIndex: startIndex + 5, correction: "weird", types: ["spelling"] };
    const once = applyCorrections(text, matches(text, rules, [spelling]));
    expect(once).toBe(`GitHub uses my ${address}. It is weird.`);
    expect(matches(once, rules)).toEqual([]);
  }
});

it("applies a phrase crossing the trusted window seam once and rejects clipped words", () => {
  expect(MAX_FIND).toBeLessThan(DOCUMENT_WINDOW_OVERLAP_CODE_UNITS / 2);
  const text = " ".repeat(3897) + "Github Pages" + " ".repeat(800);
  const windows = createDocumentProofreadWindows(text);
  expect(windows[0].trustedEnd).toBe(3900);
  const results = windows.map((win) => ({
    window: win, corrections: withReplacements(win.text, [], [{ find: "Github Pages", suggest: "site" }]),
  }));
  const mapped = prioritizeReplacements(text, mergeWindowCorrections(results));
  expect(mapped).toHaveLength(1);
  expect(text.slice(mapped[0].startIndex, mapped[0].endIndex)).toBe("Github Pages");
  expect(prioritizeReplacements("GithubTools", withReplacements("Github", [], [github]))).toEqual([]);
});

it("stores each rule separately and ignores malformed synced data", async () => {
  installChromeStorageStub({ "customReplacement:foo": 1, "customReplacement:bar": "bar" });
  await Promise.all([saveReplacement("Github", "GitHub"), saveReplacement("alot", "a lot")]);
  await saveReplacement("alot", "often");
  await removeReplacement("alot");
  expect(await loadReplacements()).toEqual([github]);
  for (const invalid of ["", " ", "x\ny", "x".repeat(MAX_FIND + 1), null]) {
    expect(validReplacement(invalid, "replace")).toBe(false);
  }
});

it("returns matching edits only, respects site levels and sends a content-free invalidation", async () => {
  const stub = makeChromeWorkerStub({
    sync: { sitePreferences: { "https://one.test/*": "essentials", "https://two.test/*": "spelling" } },
    tabs: [{ id: 1, url: "https://one.test/" }],
  });
  const { forwardHarperRequest, pageStorageSnapshot } = await loadBackgroundWorker(stub);
  const request = { type: "harper:lint", text: "Github", requestId: 1 };
  expect((await forwardHarperRequest(request)).corrections).toEqual([]);
  await saveReplacement("Github", "GitHub");
  await saveReplacement("private", "unrelated");
  expect(stub.sentMessages.at(-1).message).toEqual({ type: PAGE_REPLACEMENTS_CHANGED });
  for (const url of ["https://one.test/", "https://two.test/"]) {
    expect((await forwardHarperRequest(request, { url })).corrections).toEqual([]);
  }
  const response = await forwardHarperRequest(request, { url: "https://three.test/" });
  expect(response.corrections).toMatchObject([{ correction: "GitHub" }]);
  expect(JSON.stringify([response, await pageStorageSnapshot(), stub.runtimeMessages])).not.toContain("unrelated");
  await removeReplacement("Github");
  expect((await forwardHarperRequest(request)).corrections).toEqual([]);
});

it("rejects a stale replacement read if a rule is removed mid-request", async () => {
  const stub = makeChromeWorkerStub({ sync: { "customReplacement:Github": "GitHub" } });
  const { forwardHarperRequest, configureHarperFromStorage } = await loadBackgroundWorker(stub);
  await configureHarperFromStorage();
  const gate = Promise.withResolvers();
  const read = Promise.withResolvers();
  stub.chrome.storage.sync.get.mockImplementationOnce(async () => {
    read.resolve();
    await gate.promise;
    return { "customReplacement:Github": "GitHub" };
  });
  const pending = forwardHarperRequest({ type: "harper:lint", text: "Github", requestId: 1 });
  await read.promise;
  await removeReplacement("Github");
  gate.resolve();
  expect(await pending).toEqual({ type: "harper:stale", requestId: 1 });
});

it("invalidates the worker cache for local-only rules without exposing the list", async () => {
  const stub = makeChromeWorkerStub({ tabs: [{ id: 1, url: "https://one.test/" }] });
  const { forwardHarperRequest, pageStorageSnapshot } = await loadBackgroundWorker(stub);
  const lint = () => forwardHarperRequest({ type: "harper:lint", text: "Github", requestId: 1 });
  expect((await lint()).corrections).toEqual([]);
  await setReplacementSync(false);
  await saveReplacement("Github", "GitHub");
  await saveReplacement("private", "unrelated");
  expect((await lint()).corrections).toMatchObject([{ correction: "GitHub" }]);
  expect(stub.sentMessages.at(-1).message).toEqual({ type: PAGE_REPLACEMENTS_CHANGED });
  expect(JSON.stringify([await pageStorageSnapshot(), stub.sentMessages, stub.runtimeMessages])).not.toContain("unrelated");
  expect(await stub.chrome.storage.sync.get("customReplacement:Github")).toEqual({});
  await removeReplacement("Github");
  expect((await lint()).corrections).toEqual([]);
});
