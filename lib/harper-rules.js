// Proofly defaults; LongSentences stays locked off to protect overlapping fixes.
export const HARPER_RULE_OVERRIDES = Object.freeze({
  LongSentences: false,
  AvoidCurses: false,
});

export function parseRuleOverrides(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter(([name, state]) =>
    /^[A-Za-z][A-Za-z0-9_]{0,99}$/.test(name)
    && !["__proto__", "constructor", "prototype"].includes(name)
    && typeof state === "boolean"));
}

export function effectiveRuleOverrides(value) {
  return { ...HARPER_RULE_OVERRIDES, ...parseRuleOverrides(value), LongSentences: false };
}

// "ACoupleMore" -> "A Couple More", "RedundantIIRC" -> "Redundant IIRC".
export function ruleLabel(name) {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2");
}

// Harper's top-level groups with their descriptions, in Harper's order.
export function ruleGroups(structured) {
  return (structured?.settings ?? [])
    .filter((setting) => typeof setting?.Group?.label === "string")
    .map(({ Group }) => ({
      label: Group.label,
      description: typeof Group.description === "string" ? Group.description : "",
    }));
}

// Calls back for every Bool and OneOfMany setting with its enclosing group.
function walkStructured(structured, onSetting) {
  (function visit(node, group) {
    for (const setting of node?.settings ?? []) {
      if (setting?.Group) visit(setting.Group.child, setting.Group.label);
      else onSetting(setting, group);
    }
  })(structured, "Other");
}

// Harper's "pick one" sets (e.g. OxfordComma / NoOxfordComma). Harper still
// runs every rule that is on, so two members on at once give contradictory
// suggestions; the settings page presents each set as a single choice.
export function ruleChoices(structured) {
  const choices = [];
  walkStructured(structured, (setting, group) => {
    const names = setting?.OneOfMany?.names;
    if (!Array.isArray(names) || names.length < 2 || !names.every((n) => typeof n === "string")) return;
    const labels = setting.OneOfMany.labels;
    choices.push({
      group,
      names: [...names],
      labels: names.map((name, i) => (typeof labels?.[i] === "string" ? labels[i] : ruleLabel(name))),
    });
  });
  return choices;
}

// Structured config supplies groups, but its state is not the resolved default.
export function ruleCatalog(structured, defaults, descriptions, available) {
  const groups = new Map();
  walkStructured(structured, (setting, group) => {
    if (setting?.Bool) groups.set(setting.Bool.name, group);
    for (const name of setting?.OneOfMany?.names ?? []) groups.set(name, group);
  });
  return Object.keys({ ...defaults, ...available }).sort().map((name) => ({
    name,
    label: ruleLabel(name),
    group: groups.get(name) ?? "Other",
    description: descriptions[name] ?? "",
    defaultEnabled: HARPER_RULE_OVERRIDES[name] ?? defaults[name] === true,
    locked: name === "LongSentences",
  }));
}

function fnv1a(value) {
  let hash = 2166136261;
  for (const char of value) {
    hash ^= char.charCodeAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

// Stable revision for every input that defines the effective Harper state.
// It survives service-worker/offscreen eviction, unlike an in-memory counter.
// Rule entries are canonicalized so object insertion order cannot create a
// false configuration mismatch.
export function configurationRevision({
  dialect, words, ruleOverrides, weirpacks,
} = {}) {
  const ruleEntries = Object.entries(ruleOverrides ?? {})
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  const packEntries = Array.isArray(weirpacks)
    ? weirpacks.map((pack) => [
      typeof pack?.id === "string" ? pack.id : "",
      Array.isArray(pack?.bytes) || pack?.bytes instanceof Uint8Array
        ? [...pack.bytes]
        : [],
    ])
    : [];
  return fnv1a(JSON.stringify([
    typeof dialect === "string" ? dialect : "",
    Array.isArray(words) ? words : [],
    ruleEntries,
    packEntries,
  ]));
}
