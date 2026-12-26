// ui/settings-tabs.js: ARIA tabs for the options page. The URL hash names the
// open tab (#dictionary, #sync, ...) so reloads, in-page links and future deep
// links land on the right panel. Arrow keys, Home and End move between tabs
// (automatic activation, per the WAI-ARIA tabs pattern).

export function initSettingsTabs({ tablist, win = window, onSelect }) {
  const doc = tablist.ownerDocument;
  const tabs = [...tablist.querySelectorAll('[role="tab"]')];
  const panelOf = (tab) => doc.getElementById(tab.getAttribute("aria-controls"));
  const find = (name) => tabs.find((tab) => tab.dataset.tab === name);

  function select(name, { focus = false, writeHash = true } = {}) {
    const chosen = find(name) ?? tabs[0];
    for (const tab of tabs) {
      const on = tab === chosen;
      tab.setAttribute("aria-selected", String(on));
      tab.tabIndex = on ? 0 : -1;
      panelOf(tab).hidden = !on;
    }
    if (focus) chosen.focus();
    const hash = `#${chosen.dataset.tab}`;
    if (writeHash && win.location.hash !== hash) win.history.replaceState(null, "", hash);
    onSelect?.(chosen.dataset.tab);
    return chosen.dataset.tab;
  }

  tablist.addEventListener("click", (event) => {
    const tab = event.target.closest('[role="tab"]');
    if (tab) select(tab.dataset.tab);
  });

  tablist.addEventListener("keydown", (event) => {
    const index = tabs.indexOf(doc.activeElement);
    if (index < 0) return;
    const next = {
      ArrowRight: (index + 1) % tabs.length,
      ArrowLeft: (index - 1 + tabs.length) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    select(tabs[next].dataset.tab, { focus: true });
  });

  win.addEventListener("hashchange", () => {
    const name = win.location.hash.slice(1);
    if (find(name)) select(name, { writeHash: false });
  });

  select(win.location.hash.slice(1), { writeHash: false });

  return {
    select,
    get current() { return tabs.find((tab) => tab.getAttribute("aria-selected") === "true")?.dataset.tab; },
    // A dot on a tab whose panel needs a look (e.g. a sync error) while the
    // user is elsewhere on the page.
    setAttention(name, on) { find(name)?.toggleAttribute("data-attention", !!on); },
  };
}
