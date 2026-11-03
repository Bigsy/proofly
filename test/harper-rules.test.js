import { describe, expect, it } from "vitest";
import {
  configurationRevision, effectiveRuleOverrides, HARPER_RULE_OVERRIDES, parseRuleOverrides, ruleCatalog,
  ruleChoices, ruleGroups, ruleLabel,
} from "../lib/harper-rules.js";

describe("Proofly Harper rule configuration", () => {
  it("disables broad sentence advice and unsolicited censorship by default", () => {
    expect(HARPER_RULE_OVERRIDES).toEqual({ LongSentences: false, AvoidCurses: false });
  });

  it("revisions the complete canonical configuration", () => {
    const base = {
      dialect: "american",
      words: ["Acme", "Proofly"],
      ruleOverrides: { LongSentences: false, FutureRule: true },
    };
    const revision = configurationRevision(base);

    expect(configurationRevision({
      ...base,
      ruleOverrides: { FutureRule: true, LongSentences: false },
    })).toBe(revision);
    expect(configurationRevision({ ...base, dialect: "british" })).not.toBe(revision);
    expect(configurationRevision({ ...base, words: ["Acme"] })).not.toBe(revision);
    expect(configurationRevision({
      ...base,
      ruleOverrides: { LongSentences: true, FutureRule: true },
    })).not.toBe(revision);
    expect(configurationRevision({
      ...base,
      weirpacks: [{ id: "acme", bytes: [1, 2, 3] }],
    })).not.toBe(revision);
  });
});

it("validates overrides, preserves future names, and keeps long sentences locked off", () => {
  expect(parseRuleOverrides({ FutureRule: false, AvoidCurses: true, SpellCheck: null, bad: "false" }))
    .toEqual({ FutureRule: false, AvoidCurses: true });
  expect(effectiveRuleOverrides({ LongSentences: true, AvoidCurses: true }))
    .toEqual({ LongSentences: false, AvoidCurses: true });
});

it("uses resolved defaults instead of structured config's unset state", () => {
  const rules = ruleCatalog({ settings: [{ Group: { label: "Style", child: {
    settings: [{ Bool: { name: "AvoidCurses", state: false } }],
  } } }] }, { AvoidCurses: true, SpellCheck: true }, { AvoidCurses: "Censors words" },
  { AvoidCurses: false });
  expect(rules[0]).toMatchObject({ name: "AvoidCurses", group: "Style", defaultEnabled: false });
  expect(rules[1]).toMatchObject({ name: "SpellCheck", defaultEnabled: true });
});

it("labels rule names as words, keeping initialisms together", () => {
  expect(ruleLabel("ACoupleMore")).toBe("A Couple More");
  expect(ruleLabel("RedundantIIRC")).toBe("Redundant IIRC");
  expect(ruleLabel("AvoidCurses")).toBe("Avoid Curses");
});

it("lists Harper's top-level groups with their descriptions", () => {
  expect(ruleGroups({ settings: [
    { Group: { label: "Style", description: "Wordy phrasing.", child: { settings: [] } } },
    { Bool: { name: "Loose", state: true } },
    { Group: { label: "Spelling", child: { settings: [] } } },
  ] })).toEqual([
    { label: "Style", description: "Wordy phrasing." },
    { label: "Spelling", description: "" },
  ]);
  expect(ruleGroups(null)).toEqual([]);
});

it("reads Harper's pick-one sets and files their rules under the set's group", () => {
  const structured = { settings: [
    { Group: { label: "Punctuation", child: { settings: [
      { OneOfMany: { names: ["OxfordComma", "NoOxfordComma"], name: null, labels: ["Oxford Comma", null] } },
    ] } } },
    { OneOfMany: { names: ["Lonely"] } },
  ] };
  expect(ruleChoices(structured)).toEqual([
    { group: "Punctuation", names: ["OxfordComma", "NoOxfordComma"], labels: ["Oxford Comma", "No Oxford Comma"] },
  ]);
  const rules = ruleCatalog(structured, { OxfordComma: true, NoOxfordComma: false }, {}, {});
  expect(rules.map((rule) => [rule.name, rule.group])).toEqual([
    ["NoOxfordComma", "Punctuation"], ["OxfordComma", "Punctuation"],
  ]);
  expect(ruleChoices(null)).toEqual([]);
});
