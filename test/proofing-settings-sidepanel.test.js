import { afterEach, describe, expect, it } from "vitest";
import { createMockProofreader } from "./helpers/mock-proofreader.js";
import { $, loadPage, settle } from "./helpers/page.js";

afterEach(() => { document.documentElement.innerHTML = ""; });

describe("side-panel dialect setting", () => {
  it("loads the persisted choice and saves user changes", async () => {
    await loadPage({ storage: { proofingSettings: { dialect: "british" } } });
    expect($("proofingDialect").value).toBe("british");

    $("proofingDialect").value = "australian";
    $("proofingDialect").dispatchEvent(new Event("change", { bubbles: true }));
    await settle();

    expect(await chrome.storage.sync.get("proofingSettings"))
      .toEqual({ proofingSettings: { dialect: "australian" } });

    await chrome.storage.sync.set({ proofingSettings: { dialect: "canadian" } });
    expect($("proofingDialect").value).toBe("canadian");
  });
});

it("closes a stale popup before a rule change refreshes its correction indices", async () => {
  const mock = createMockProofreader({ results: [{ corrections: [
    { startIndex: 0, endIndex: 3, correction: "good", rule: "SpellCheck" },
  ] }] });
  await loadPage({ text: "bad", mock });
  $("editor").setSelectionRange(1, 1);
  $("editor").dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect($("popup").hidden).toBe(false);
  await chrome.storage.sync.set({ proofingSettings: { dialect: "auto", ruleOverrides: { SpellCheck: false } } });
  expect($("popup").hidden).toBe(true);
});

it("uses original spans for Developer mode Apply all and Undo, even after emoji", async () => {
  const text = "😀 `wierd` [wierd](https://wierd.test) is wierd.";
  const mock = createMockProofreader({ results: [{
    corrections: [...text.matchAll(/wierd/g)].map(({ index }) => ({
      startIndex: index, endIndex: index + 5, correction: "weird", types: ["spelling"],
    })),
  }] });
  await loadPage({ text, mock, localStorage: { notesDeveloperMode: true } });
  expect($("developerMode").checked).toBe(true);
  expect(mock.ledger.instances[0].proofreadCalls[0].match(/wierd/g)).toHaveLength(2);
  $("applyBtn").click();
  await settle();
  expect($("editor").value).toBe("😀 `wierd` [weird](https://wierd.test) is weird.");
  $("toastUndo").click();
  expect($("editor").value).toBe(text);
});

it("switches the notes filter without editing text or changing site preferences", async () => {
  const text = "See `wierd`.";
  const mock = createMockProofreader({ results: [
    { corrections: [{ startIndex: 5, endIndex: 10, correction: "weird" }] },
    { corrections: [] },
  ] });
  await loadPage({ text, mock });
  expect($("applyBtn").disabled).toBe(false);
  $("developerMode").click();
  expect($("applyBtn").disabled).toBe(true);
  await settle();
  expect($("editor").value).toBe(text);
  expect(mock.ledger.instances[1].proofreadCalls[0]).not.toContain("wierd");
  expect((await chrome.storage.local.get("notesDeveloperMode")).notesDeveloperMode).toBe(true);
  expect(await chrome.storage.sync.get("sitePreferences")).toEqual({});
});

it("respects a change from another panel and avoids linting a code-only note", async () => {
  const mock = createMockProofreader();
  const text = "```js\nlet wierd = 12;\n```";
  await loadPage({ text, mock, localStorage: { notesDeveloperMode: true } });
  expect(mock.ledger.instances).toHaveLength(0);
  expect($("applyBtn").disabled).toBe(true);
  await chrome.storage.local.set({ notesDeveloperMode: false });
  await settle();
  expect($("developerMode").checked).toBe(false);
  expect(mock.ledger.instances[0].proofreadCalls).toEqual([text]);
});
