// ui/harper-rules-page.js: the Proofreading tab of the options page.
// A category list on the left scopes a list of rules on the right. Most rules
// are a single switch; Harper's "pick one" sets (OxfordComma / NoOxfordComma,
// ...) are one radio choice, because Harper runs every member that is on and
// two at once give contradictory suggestions. Overrides are stored only where
// a rule differs from Harper's default, so returning a rule to its default
// clears the override. Settings UI consumes plain metadata; the offscreen
// service owns Harper.

const LOCKED_NOTE = "Kept off because whole-sentence suggestions can hide useful corrections.";
const CHOICE_NOTE = "Pick one. Harper gives contradictory suggestions when more than one is on.";
const CONFLICT_NOTE = "More than one is on, so these suggestions contradict each other. Pick one.";
const TRAILING_GROUPS = ["Miscellaneous", "Other"];
const FALLBACK_DESCRIPTIONS = { Other: "Rules Harper doesn't assign to a category." };
const SCOPES = {
  optional: {
    label: "Opt-in checks",
    description: "Harper ships these switched off. Turn on any that suit your writing.",
    empty: "No opt-in checks in this version of Harper.",
  },
  changed: {
    label: "Your changes",
    description: "Rules you've switched away from Harper's default.",
    empty: "You haven't changed any rules.",
  },
  all: {
    label: "All rules",
    description: "Every Harper check, grouped by category.",
    empty: "No rules available.",
  },
};

// One row in the list: a lone rule, or a "pick one" set of rules.
function buildItems(rules, choices) {
  const byName = new Map(rules.map((rule) => [rule.name, rule]));
  const choiceOf = new Map();
  for (const choice of Array.isArray(choices) ? choices : []) {
    const members = (Array.isArray(choice?.names) ? choice.names : []).map((name) => byName.get(name));
    if (members.length < 2 || members.some((rule) => !rule || rule.locked || choiceOf.has(rule.name))) continue;
    const item = {
      key: `choice:${choice.names.join("|")}`,
      group: members[0].group,
      members,
      labels: members.map((rule, i) => (typeof choice.labels?.[i] === "string" ? choice.labels[i] : rule.label)),
    };
    item.title = item.labels.join(" / ");
    for (const rule of members) choiceOf.set(rule.name, item);
  }
  const items = new Set();
  for (const rule of rules) {
    items.add(choiceOf.get(rule.name)
      ?? { key: rule.name, group: rule.group, members: [rule], labels: null, title: rule.label });
  }
  return [...items].sort((a, b) => a.title.localeCompare(b.title));
}

export async function initHarperRulesPage({ els, store, loadRules }) {
  let rules = [];
  let items = [];
  let oxfordChoice;
  const quickChecks = new Map();
  let groupInfo = new Map();
  let groupOrder = [];
  let settings = {};
  let scope = "optional";
  let scopeBeforeSearch = null;
  let query = "";
  let resetArmed = false;
  let queue = Promise.resolve();

  const overrides = () => settings.ruleOverrides ?? {};
  const isChanged = (rule) => !rule.locked && Object.hasOwn(overrides(), rule.name);
  const isOn = (rule) => !rule.locked && (isChanged(rule) ? overrides()[rule.name] : rule.defaultEnabled);
  const itemChanged = (item) => item.members.some(isChanged);
  const itemOn = (item) => item.members.some(isOn);
  const isGroup = (key) => !Object.hasOwn(SCOPES, key);
  const matches = (item) => !query || item.members.some((rule) =>
    `${rule.name} ${rule.label} ${rule.group} ${rule.description}`.toLowerCase().includes(query))
    || item.title.toLowerCase().includes(query);
  const inScope = (item, key) => key === "all"
    || (key === "optional" && !item.labels && !item.members[0].defaultEnabled)
    || (key === "changed" && itemChanged(item))
    || item.group === key;
  const visible = (key) => items.filter((item) => inScope(item, key) && matches(item));

  function setStatus(text, isError = false) {
    els.status.textContent = text;
    els.status.classList.toggle("error", isError);
  }

  // Backticked spans in Harper's descriptions are examples; show them as code.
  function describe(el, text) {
    String(text ?? "").split("`").forEach((part, i) => {
      if (!part) return;
      if (i % 2) {
        const code = document.createElement("code");
        code.textContent = part;
        el.append(code);
      } else {
        el.append(part);
      }
    });
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function navButton(key, label, count, { changed = false } = {}) {
    const button = el("button", "rule-nav__item");
    button.type = "button";
    button.dataset.scope = key;
    if (key === scope) button.setAttribute("aria-current", "true");
    button.disabled = !!query && count === 0 && key !== scope;
    button.append(el("span", "rule-nav__label", label));
    if (changed) {
      const dot = el("span", "rule-nav__dot");
      dot.title = "Has changes";
      button.append(dot);
    }
    button.append(el("span", "rule-nav__count", String(count)));
    button.addEventListener("click", () => selectScope(key));
    return button;
  }

  function renderNav() {
    const entries = [
      navButton("optional", SCOPES.optional.label, visible("optional").length),
      navButton("changed", SCOPES.changed.label, visible("changed").length),
      navButton("all", SCOPES.all.label, visible("all").length),
      el("p", "rule-nav__heading", "Categories"),
    ];
    for (const group of groupOrder) {
      const members = items.filter((item) => item.group === group);
      entries.push(navButton(group, group, members.filter(matches).length, {
        changed: members.some(itemChanged),
      }));
    }
    els.nav.replaceChildren(...entries);
  }

  function rowTitle(text, item, locked = false) {
    const title = el("strong", "", text);
    if (locked || itemChanged(item)) title.append(" ", el("span", "rule-tag", locked ? "Always off" : "Changed"));
    return title;
  }

  function resetButton(item, label) {
    const reset = el("button", "rule-row__reset", "Reset");
    reset.type = "button";
    reset.dataset.reset = item.key;
    reset.dataset.item = item.key;
    reset.setAttribute("aria-label", `Reset ${label} to default`);
    reset.addEventListener("click", () => persist((next) => {
      for (const rule of item.members) delete next[rule.name];
      return next;
    }));
    return reset;
  }

  function ruleRow(item) {
    const [rule] = item.members;
    const id = `rule-${rule.name}`;
    const row = el("div", "rule-row");
    row.classList.toggle("rule-row--changed", itemChanged(item));

    const text = el("label", "rule-row__text");
    text.htmlFor = id;
    const description = el("small");
    describe(description, rule.locked ? LOCKED_NOTE : rule.description);
    text.append(rowTitle(rule.label, item, rule.locked), description);
    row.append(text);
    if (itemChanged(item)) {
      row.append(resetButton(item, `${rule.label} (default ${rule.defaultEnabled ? "on" : "off"})`));
    }

    const toggle = document.createElement("input");
    toggle.type = "checkbox";
    toggle.setAttribute("role", "switch");
    toggle.id = id;
    toggle.dataset.rule = rule.name;
    toggle.dataset.item = item.key;
    toggle.checked = isOn(rule);
    toggle.disabled = !!rule.locked;
    toggle.addEventListener("change", () => choose(item, toggle.checked ? rule.name : null));
    row.append(toggle);
    return row;
  }

  // Writes the overrides that leave exactly `chosen` on (or none, for null).
  function choose(item, chosen) {
    persist((next) => {
      for (const rule of item.members) {
        const value = rule.name === chosen;
        if (value === rule.defaultEnabled) delete next[rule.name];
        else next[rule.name] = value;
      }
      return next;
    });
  }

  function selectedChoice(item) {
    const on = item.members.filter(isOn);
    return on.length === 1 ? on[0].name : on.length === 0 ? "" : null;
  }

  function choiceRow(item, index) {
    const selected = selectedChoice(item);
    const defaults = item.members.filter((rule) => rule.defaultEnabled);
    const defaultName = defaults.length === 1 ? defaults[0].name : defaults.length === 0 ? "" : null;
    const titleId = `choice-${index}-title`;

    const row = el("div", "rule-row rule-row--choice");
    row.classList.toggle("rule-row--changed", itemChanged(item));
    row.setAttribute("role", "radiogroup");
    row.setAttribute("aria-labelledby", titleId);

    const text = el("div", "rule-row__text");
    const title = rowTitle(item.title, item);
    title.id = titleId;
    text.append(title, el("small", "", CHOICE_NOTE));
    if (selected === null) text.append(el("p", "rule-row__warning", CONFLICT_NOTE));

    const options = el("div", "rule-options");
    const option = (name, label, description) => {
      const wrap = el("label", "rule-option");
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = `choice-${index}`;
      radio.value = name;
      radio.dataset.item = item.key;
      radio.dataset.option = `${item.key}#${name}`;
      if (name) radio.dataset.rule = name;
      radio.checked = selected === name;
      radio.addEventListener("change", () => { if (radio.checked) choose(item, name || null); });
      const copy = el("span", "rule-option__copy");
      const heading = el("span", "rule-option__label", label);
      if (defaultName === name) heading.append(" ", el("span", "rule-option__default", "default"));
      copy.append(heading);
      if (description) {
        const small = el("small");
        describe(small, description);
        copy.append(small);
      }
      wrap.append(radio, copy);
      return wrap;
    };
    item.members.forEach((rule, i) => options.append(option(rule.name, item.labels[i], rule.description)));
    options.append(option("", "Don't check"));
    text.append(options);
    row.append(text);
    if (itemChanged(item)) row.append(resetButton(item, item.title));
    return row;
  }

  const visibleRows = new Map();
  function itemRow(item) {
    const row = item.labels ? choiceRow(item, items.indexOf(item)) : ruleRow(item);
    visibleRows.set(item, row);
    return row;
  }

  function renderHead(shown) {
    const info = isGroup(scope)
      ? { label: scope, description: groupInfo.get(scope) || FALLBACK_DESCRIPTIONS[scope] || "" }
      : SCOPES[scope];
    const description = query ? `Rules matching “${els.search.value.trim()}”.`
      : scope === "all" && items.length < rules.length
        ? `${rules.length} rules share ${items.length} settings because some checks offer a choice of styles.`
        : info.description;
    els.title.textContent = info.label;
    els.description.textContent = description;
    els.description.hidden = !description;
    const on = shown.filter(itemOn).length;
    const unit = shown.some((item) => item.labels) ? "setting" : "rule";
    els.count.textContent = query
      ? `${shown.length} ${shown.length === 1 ? "match" : "matches"} · ${on} on`
      : `${shown.length} ${unit}${shown.length === 1 ? "" : "s"} · ${on} on`;
  }

  function renderList(shown) {
    visibleRows.clear();
    if (!shown.length) {
      const empty = el("p", "placeholder",
        query ? `No rules match “${els.search.value.trim()}”.` : SCOPES[scope]?.empty ?? "No rules.");
      els.list.replaceChildren(empty);
      return;
    }
    if (isGroup(scope)) {
      els.list.replaceChildren(...shown.map(itemRow));
      return;
    }
    const sections = [];
    for (const group of groupOrder) {
      const members = shown.filter((item) => item.group === group);
      if (!members.length) continue;
      const section = el("section", "rule-group");
      section.append(el("h3", "", group), ...members.map(itemRow));
      sections.push(section);
    }
    els.list.replaceChildren(...sections);
  }

  // Re-rendering replaces the rows, so put focus back on the same control,
  // or on the same rule when that control is gone (e.g. its Reset link).
  function focusTarget() {
    const data = document.activeElement?.dataset ?? {};
    if (data.scope) return () => [...els.nav.querySelectorAll("[data-scope]")]
      .find((node) => node.dataset.scope === data.scope && !node.disabled);
    if (!data.item) return null;
    return () => {
      const controls = [...els.list.querySelectorAll("[data-item]")]
        .filter((node) => node.dataset.item === data.item && !node.disabled);
      const same = (node) => (data.option ? node.dataset.option === data.option
        : data.reset ? node.dataset.reset === data.reset : node.dataset.rule === data.rule && !node.dataset.option);
      return controls.find(same)
        ?? controls.find((node) => node.type === "radio" ? node.checked : node.dataset.rule)
        ?? controls[0];
    };
  }

  function renderPreferences() {
    els.dialect.value = settings.dialect ?? "auto";
    for (const [input, item] of quickChecks) {
      input.checked = itemOn(item);
    }
    if (oxfordChoice) {
      const selected = selectedChoice(oxfordChoice);
      els.oxford.value = selected ?? "conflict";
      els.example.textContent = {
        OxfordComma: "I bought apples, pears, and oranges.",
        NoOxfordComma: "I bought apples, pears and oranges.",
        "": "Allow either style in lists.",
        conflict: CONFLICT_NOTE,
      }[els.oxford.value];
    }
    // A paired preference counts once, just as it does in Your changes.
    els.summary.textContent = `${rules.length} rules · ${items.filter(itemChanged).length} customised`;
  }

  // A settings change only affects the rows for the changed rules. The
  // "Your changes" scope can gain or lose entire categories, so rebuild it.
  function applySettings(next) {
    const previous = overrides();
    settings = next;
    const changed = new Set([...Object.keys(previous), ...Object.keys(overrides())]
      .filter((name) => previous[name] !== overrides()[name]));
    if (changed.size) render(changed);
    else renderPreferences();
  }

  function render(changed) {
    const refocus = focusTarget();
    renderPreferences();
    const shown = visible(scope);
    renderNav();
    renderHead(shown);
    if (!changed || scope === "changed") {
      renderList(shown);
    } else {
      for (const [item, row] of visibleRows) {
        if (item.members.some(({ name }) => changed.has(name))) row.replaceWith(itemRow(item));
      }
    }
    els.reset.disabled = !Object.keys(overrides()).length;
    if (els.reset.disabled) disarmReset();
    refocus?.()?.focus();
  }

  function selectScope(key) {
    scope = key;
    scopeBeforeSearch = null;
    render();
    if (els.head.getBoundingClientRect?.().top < 0) els.head.scrollIntoView?.();
  }

  // Saves run one at a time so quick successive toggles each land on the
  // previous result instead of racing on a stale read.
  function save(patch) {
    queue = queue.then(async () => {
      try {
        const current = await store.loadProofingSettings();
        applySettings(await store.saveProofingSettings(patch(current)));
        setStatus("Saved. Applies to notes and enabled websites.");
      } catch {
        setStatus("Could not save preferences. Try again.", true);
        render(); // Roll back the optimistic switch even if storage never changed.
      }
    });
    return queue;
  }

  function persist(mutate) {
    return save((current) => ({ ruleOverrides: mutate({ ...current.ruleOverrides }) }));
  }

  els.dialect.addEventListener("change", () => {
    const dialect = els.dialect.value;
    save(() => ({ dialect }));
  });
  els.oxford.addEventListener("change", () => {
    if (oxfordChoice) choose(oxfordChoice, els.oxford.value || null);
  });
  els.preferences.addEventListener("change", ({ target }) => {
    const item = quickChecks.get(target);
    if (item) choose(item, target.checked ? target.dataset.check : null);
  });

  function disarmReset() {
    resetArmed = false;
    els.reset.textContent = "Reset all rules";
    els.reset.classList.remove("btn--confirm");
  }

  // Two-step inline confirm, matching the dictionary's Clear all.
  els.reset.addEventListener("click", () => {
    if (!resetArmed) {
      resetArmed = true;
      els.reset.textContent = "Confirm reset";
      els.reset.classList.add("btn--confirm");
      return;
    }
    disarmReset();
    persist(() => ({}));
  });
  els.reset.addEventListener("blur", disarmReset);

  els.search.addEventListener("input", () => {
    const next = els.search.value.trim().toLowerCase();
    if (next && !query) {
      scopeBeforeSearch = scope;
      scope = "all";
    } else if (!next && query && scopeBeforeSearch) {
      scope = scopeBeforeSearch;
      scopeBeforeSearch = null;
    }
    query = next;
    render();
  });
  els.retry.addEventListener("click", load);
  store.onProofingSettingsChanged(applySettings);

  function adopt(response) {
    rules = response.rules;
    items = buildItems(rules, response.choices);
    // Use only controls supported by this runtime. Never split an either/or
    // choice or let a shortcut override a locked rule.
    quickChecks.clear();
    for (const input of els.preferences.querySelectorAll("[data-check]")) {
      const item = items.find((entry) => entry.key === input.dataset.check && !entry.members[0].locked);
      input.closest("label").hidden = !item;
      if (item) quickChecks.set(input, item);
    }
    oxfordChoice = items.find((item) => item.labels && item.members.length === 2
      && item.members.every(({ name }) => name === "OxfordComma" || name === "NoOxfordComma"));
    els.oxford.closest("label").hidden = !oxfordChoice;
    groupInfo = new Map((Array.isArray(response.groups) ? response.groups : [])
      .map((group) => [group.label, group.description]));
    const rank = (group) => TRAILING_GROUPS.indexOf(group);
    groupOrder = [...new Set(items.map((item) => item.group))].sort((a, b) =>
      rank(a) - rank(b) || a.localeCompare(b));
    if (scope === "optional" && !items.some((item) => inScope(item, "optional"))) scope = groupOrder[0] ?? "all";
  }

  async function load() {
    els.retry.hidden = true;
    els.preferences.hidden = els.advanced.hidden = true;
    setStatus("Loading proofreading rules…");
    try {
      const [nextSettings, response] = await Promise.all([store.loadProofingSettings(), loadRules()]);
      if (response?.type !== "harper:rules" || !Array.isArray(response.rules)) throw new Error("Rules unavailable");
      settings = nextSettings;
      adopt(response);
      els.search.placeholder = `Search ${rules.length} rules…`;
      render();
      els.preferences.hidden = false;
      els.advanced.hidden = false;
      setStatus("Changes save automatically and sync with Chrome.");
    } catch {
      setStatus("Could not load proofreading rules.", true);
      els.retry.hidden = false;
    }
  }
  await load();
}
