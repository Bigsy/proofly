import { afterEach, expect, it, vi } from "vitest";
import { initHarperRulesPage } from "../ui/harper-rules-page.js";
import optionsHtml from "../options/options.html?raw";

const rules = [
  { name: "AvoidCurses", label: "Avoid Curses", group: "Style", description: "Censor `offensive` language", defaultEnabled: false },
  { name: "LongSentences", label: "Long Sentences", group: "Style", defaultEnabled: false, locked: true },
  { name: "NoOxfordComma", label: "No Oxford Comma", group: "Punctuation", description: "No comma before `and`", defaultEnabled: false },
  { name: "OxfordComma", label: "Oxford Comma", group: "Punctuation", description: "Comma before `and`", defaultEnabled: true },
  { name: "SpellCheck", label: "Spell Check", group: "Spelling", description: "Check spelling", defaultEnabled: true },
  { name: "Stray", label: "Stray", group: "Other", description: "Ungrouped rule", defaultEnabled: true },
];
const groups = [
  { label: "Style", description: "Wordy or weak phrasing." },
  { label: "Spelling", description: "Misspellings." },
  { label: "Punctuation", description: "Commas and spacing." },
];
const choices = [
  { group: "Punctuation", names: ["OxfordComma", "NoOxfordComma"], labels: ["Oxford Comma", "No Oxford Comma"] },
];
const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
afterEach(() => { document.body.replaceChildren(); });

async function setup({ failSave = false, failLoad = false, overrides = { FutureRule: false } } = {}) {
  document.body.innerHTML = optionsHtml.match(/<body>([\s\S]*)<\/body>/)[1];
  const $ = (id) => document.getElementById(id);
  const els = {
    preferences: $("writingPreferences"), dialect: $("ruleDialect"),
    oxford: $("ruleOxford"), example: $("oxfordExample"),
    advanced: $("advancedRules"), summary: $("ruleSummary"),
    search: $("ruleSearch"), nav: $("ruleNav"), list: $("ruleList"),
    head: $("ruleHead"), title: $("ruleTitle"), description: $("ruleDescription"),
    count: $("ruleCount"), reset: $("ruleReset"), status: $("ruleStatus"), retry: $("ruleRetry"),
  };
  let settings = { dialect: "british", ruleOverrides: overrides };
  const store = {
    loadProofingSettings: async () => settings,
    onProofingSettingsChanged: vi.fn(),
    saveProofingSettings: vi.fn(async (patch) => {
      if (failSave) throw new Error("quota");
      settings = { ...settings, ...patch };
      return settings;
    }),
  };
  const loadRules = vi.fn(async () => {
    if (failLoad && loadRules.mock.calls.length === 1) throw new Error("unavailable");
    return { type: "harper:rules", rules, groups, choices };
  });
  await initHarperRulesPage({ els, store, loadRules });
  return { els, store };
}

const toggle = (els, name) => els.list.querySelector(`[role="switch"][data-rule="${name}"]`);
const navItem = (els, scope) => els.nav.querySelector(`[data-scope="${scope}"]`);
const shownSwitches = (els) => [...els.list.querySelectorAll('[role="switch"]')].map((el) => el.dataset.rule);
const radios = (els) => [...els.list.querySelectorAll('input[type="radio"]')];
const checkedRadio = (els) => radios(els).find((el) => el.checked)?.value;
const pick = (els, value) => {
  const radio = radios(els).find((el) => el.value === value);
  radio.checked = true;
  radio.dispatchEvent(new Event("change"));
};
const search = (els, value) => {
  els.search.value = value;
  els.search.dispatchEvent(new Event("input"));
};

const select = (field, value) => {
  field.value = value;
  field.dispatchEvent(new Event("change", { bubbles: true }));
};

it("opens with supported preferences and a collapsed, unfiltered rule summary", async () => {
  const { els, store } = await setup({ overrides: { SpellCheck: false, FutureRule: true } });
  expect(els.preferences.hidden).toBe(false);
  expect(els.advanced.open).toBe(false);
  expect(els.dialect.value).toBe("british");
  expect(els.preferences.querySelector('[data-check="SpellCheck"]').checked).toBe(false);
  expect(els.preferences.querySelector('[data-check="RepeatedWords"]').closest("label").hidden).toBe(true);
  expect(els.summary.textContent).toBe("6 rules · 1 customised");
  els.advanced.open = true;
  navItem(els, "all").click();
  expect(els.description.textContent).toContain("6 rules share 5 settings");
  search(els, "curses");
  expect(els.summary.textContent).toBe("6 rules · 1 customised");
  expect(store.saveProofingSettings).not.toHaveBeenCalled();
});

it("keeps shortcuts, advanced switches and synced settings aligned across queued saves", async () => {
  const { els, store } = await setup();
  const profanity = els.preferences.querySelector('[data-check="AvoidCurses"]');
  profanity.click();
  select(els.dialect, "canadian");
  select(els.oxford, "NoOxfordComma");
  await settle();
  expect(await store.loadProofingSettings()).toEqual({
    dialect: "canadian",
    ruleOverrides: { FutureRule: false, AvoidCurses: true, OxfordComma: false, NoOxfordComma: true },
  });
  expect(els.summary.textContent).toBe("6 rules · 2 customised");
  expect(toggle(els, "AvoidCurses").checked).toBe(true);
  toggle(els, "AvoidCurses").click();
  await settle();
  expect(profanity.checked).toBe(false);
  navItem(els, "changed").click();
  expect(checkedRadio(els)).toBe("NoOxfordComma");
  pick(els, "");
  await settle();
  expect(els.oxford.value).toBe("");
  store.onProofingSettingsChanged.mock.calls[0][0]({ dialect: "auto" });
  expect(els.dialect.value).toBe("auto");
  expect(els.oxford.value).toBe("OxfordComma");
  expect(els.summary.textContent).toBe("6 rules · 0 customised");
});

it("keeps conflicting Oxford settings visible until the user chooses a style", async () => {
  const { els, store } = await setup({ overrides: { NoOxfordComma: true } });
  expect(els.oxford.value).toBe("conflict");
  expect(store.saveProofingSettings).not.toHaveBeenCalled();
  select(els.oxford, "");
  await settle();
  expect((await store.loadProofingSettings()).ruleOverrides).toEqual({ OxfordComma: false });
});

it("restores the saved preferences when a quick change fails", async () => {
  const { els } = await setup({ failSave: true });
  select(els.dialect, "indian");
  select(els.oxford, "");
  await settle();
  expect(els.dialect.value).toBe("british");
  expect(els.oxford.value).toBe("OxfordComma");
  expect(els.status.textContent).toContain("Could not save");
});

it("starts advanced rules on opt-in checks and lists categories alphabetically with Other last", async () => {
  const { els } = await setup();
  expect(els.title.textContent).toBe("Opt-in checks");
  // NoOxfordComma is off by default but belongs to a choice, not the opt-ins.
  expect(shownSwitches(els)).toEqual(["AvoidCurses", "LongSentences"]);
  expect(toggle(els, "LongSentences").disabled).toBe(true);
  expect(toggle(els, "LongSentences").checked).toBe(false);
  const categories = [...els.nav.querySelectorAll("[data-scope]")].map((el) => el.dataset.scope).slice(3);
  expect(categories).toEqual(["Punctuation", "Spelling", "Style", "Other"]);
  expect(els.list.querySelector("code").textContent).toBe("offensive");
});

it("shows a category with Harper's description", async () => {
  const { els } = await setup();
  navItem(els, "Spelling").click();
  expect(els.title.textContent).toBe("Spelling");
  expect(els.description.textContent).toBe("Misspellings.");
  expect(els.count.textContent).toBe("1 rule · 1 on");
  expect(navItem(els, "Spelling").getAttribute("aria-current")).toBe("true");
  expect(shownSwitches(els)).toEqual(["SpellCheck"]);
});

it("stores an override only while a rule differs from its default", async () => {
  const { els, store } = await setup();
  const curses = toggle(els, "AvoidCurses");
  curses.checked = true;
  curses.dispatchEvent(new Event("change"));
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: { FutureRule: false, AvoidCurses: true } });
  expect(els.status.textContent).toContain("Saved");
  expect(els.list.querySelector('[data-reset="AvoidCurses"]')).not.toBe(null);
  expect(navItem(els, "changed").textContent).toContain("1");

  const back = toggle(els, "AvoidCurses");
  back.checked = false;
  back.dispatchEvent(new Event("change"));
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: { FutureRule: false } });
  expect(els.list.querySelector('[data-reset="AvoidCurses"]')).toBe(null);
});

it("resets one rule, and resets all rules after a second click", async () => {
  const { els, store } = await setup({ overrides: { SpellCheck: false, Stray: false } });
  navItem(els, "changed").click();
  expect(shownSwitches(els)).toEqual(["SpellCheck", "Stray"]);
  els.list.querySelector('[data-reset="SpellCheck"]').click();
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: { Stray: false } });
  expect(shownSwitches(els)).toEqual(["Stray"]);

  els.reset.click();
  expect(store.saveProofingSettings).toHaveBeenCalledTimes(1);
  expect(els.reset.textContent).toBe("Confirm reset");
  els.reset.click();
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: {} });
  expect(els.reset.disabled).toBe(true);
  expect(els.reset.textContent).toBe("Reset all rules");
});

it("searches every category and returns to the previous view when cleared", async () => {
  const { els } = await setup();
  navItem(els, "Spelling").click();
  search(els, "ungrouped");
  expect(els.title.textContent).toBe("All rules");
  expect(shownSwitches(els)).toEqual(["Stray"]);
  expect(navItem(els, "Spelling").disabled).toBe(true);
  expect(els.count.textContent).toBe("1 match · 1 on");
  search(els, "");
  expect(els.title.textContent).toBe("Spelling");
  expect(shownSwitches(els)).toEqual(["SpellCheck"]);
});

it("shows a Harper pick-one set as a single choice in its own category", async () => {
  const { els, store } = await setup();
  navItem(els, "Punctuation").click();
  expect(els.count.textContent).toBe("1 setting · 1 on");
  expect(shownSwitches(els)).toEqual([]);
  expect(els.list.querySelector('[role="radiogroup"]').textContent).toContain("Oxford Comma / No Oxford Comma");
  expect(radios(els).map((el) => el.value)).toEqual(["OxfordComma", "NoOxfordComma", ""]);
  expect(checkedRadio(els)).toBe("OxfordComma");

  pick(els, "NoOxfordComma");
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({
    ruleOverrides: { FutureRule: false, OxfordComma: false, NoOxfordComma: true },
  });
  expect(checkedRadio(els)).toBe("NoOxfordComma");

  pick(els, "");
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: { FutureRule: false, OxfordComma: false } });
  expect(checkedRadio(els)).toBe("");

  pick(els, "OxfordComma");
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: { FutureRule: false } });
});

it("flags a set with more than one rule on and resolves it to one choice", async () => {
  const { els, store } = await setup({ overrides: { NoOxfordComma: true } });
  navItem(els, "changed").click();
  expect(els.list.querySelector(".rule-row__warning")).not.toBe(null);
  expect(checkedRadio(els)).toBe(undefined);
  pick(els, "NoOxfordComma");
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: { OxfordComma: false, NoOxfordComma: true } });
  expect(els.list.querySelector(".rule-row__warning")).toBe(null);

  els.list.querySelector("[data-reset]").click();
  await settle();
  expect(store.saveProofingSettings).toHaveBeenLastCalledWith({ ruleOverrides: {} });
});

it("shows save failures and restores the saved state", async () => {
  const { els } = await setup({ failSave: true });
  const curses = toggle(els, "AvoidCurses");
  curses.checked = true;
  curses.dispatchEvent(new Event("change"));
  await settle();
  expect(els.status.textContent).toContain("Could not save");
  expect(toggle(els, "AvoidCurses").checked).toBe(false);
});

it("retries a failed metadata load", async () => {
  const { els } = await setup({ failLoad: true });
  expect(els.retry.hidden).toBe(false);
  els.retry.click();
  await settle();
  expect(els.retry.hidden).toBe(true);
  expect(shownSwitches(els)).toEqual(["AvoidCurses", "LongSentences"]);
});

it("keeps unrelated controls in place when changing one rule or the dialect", async () => {
  const { els } = await setup();
  navItem(els, "all").click();
  const spelling = toggle(els, "SpellCheck");
  toggle(els, "AvoidCurses").click();
  await settle();
  expect(toggle(els, "AvoidCurses").checked).toBe(true);
  expect(toggle(els, "SpellCheck")).toBe(spelling);
  select(els.dialect, "canadian");
  await settle();
  expect(toggle(els, "SpellCheck")).toBe(spelling);
});
