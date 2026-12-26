import {
  MAX_FIND, MAX_SUGGEST, parseReplacementFile, replacementCycles, serializeReplacements, validReplacement,
} from "../lib/replacements.js";

export function initReplacementsPage({ els, store }) {
  els.find.maxLength = MAX_FIND;
  els.suggest.maxLength = MAX_SUGGEST;
  let rules = [];
  let editing = null;
  let loading = 0;
  let busy = false;
  let loaded = false;

  function report(message, error = false) {
    els.status.textContent = message;
    els.status.classList.toggle("error", error);
    if (error && els.preview.classList.contains("error")) els.preview.hidden = true;
  }

  function edit(rule) {
    editing = rule;
    els.find.value = rule?.find ?? "";
    els.suggest.value = rule?.suggest ?? "";
    els.find.readOnly = !!rule;
    els.save.textContent = rule ? "Save" : "Add rule";
    els.cancel.hidden = !rule;
    report("");
    preview();
    (rule ? els.suggest : els.find).focus();
  }

  function preview() {
    const find = els.find.value.trim();
    const suggest = els.suggest.value.trim();
    const panel = els.preview;
    panel.hidden = !find || !suggest;
    panel.replaceChildren();
    panel.classList.remove("error");
    if (panel.hidden) return;
    const valid = validReplacement(find, suggest);
    if (!valid || replacementCycles([...rules, { find, suggest }]).has(find)) {
      if (els.status.classList.contains("error")) {
        panel.hidden = true;
        return;
      }
      panel.classList.add("error");
      panel.textContent = !valid
        ? "Enter two different words or phrases." : "This would create a replacement loop.";
      return;
    }
    const original = document.createElement("del");
    original.textContent = find;
    const replacement = document.createElement("ins");
    replacement.textContent = suggest;
    panel.append("Preview   ", original, "  →  ", replacement);
  }

  function row(rule, paused) {
    const item = document.createElement("li");
    item.className = "replacement-row";
    const find = document.createElement("span");
    find.textContent = rule.find;
    const arrow = document.createElement("span");
    arrow.className = "replacement-arrow";
    arrow.textContent = "→";
    const suggest = document.createElement("strong");
    suggest.textContent = rule.suggest;
    const actions = document.createElement("div");
    actions.className = "replacement-actions";
    const change = document.createElement("button");
    change.className = "btn";
    change.textContent = "Edit";
    change.setAttribute("aria-label", `Edit replacement for ${rule.find}`);
    change.addEventListener("click", () => edit(rule));
    const remove = document.createElement("button");
    remove.className = "btn btn--danger";
    remove.setAttribute("aria-label", `Remove replacement for ${rule.find}`);
    remove.textContent = "Remove";
    remove.addEventListener("click", () => {
      if (remove.textContent === "Remove") {
        remove.textContent = "Confirm";
        remove.setAttribute("aria-label", `Confirm removal of ${rule.find}`);
        return;
      }
      persist(rule.find, null);
    });
    remove.addEventListener("blur", () => {
      remove.textContent = "Remove";
      remove.setAttribute("aria-label", `Remove replacement for ${rule.find}`);
    });
    actions.append(change, remove);
    item.append(find, arrow, suggest, actions);
    if (paused) {
      const warning = document.createElement("small");
      warning.className = "replacement-paused";
      warning.textContent = "Paused · replacement loop";
      find.append(document.createElement("br"), warning);
    }
    return item;
  }

  function controls() {
    els.form.inert = busy;
    els.list.inert = busy || !loaded;
    for (const control of [els.save, els.importBtn, els.sync]) control.disabled = busy || !loaded;
    els.exportBtn.disabled = busy || !loaded || !rules.length;
  }

  async function refresh() {
    const request = ++loading;
    els.retry.hidden = true;
    try {
      const next = await store.loadReplacementState();
      if (request !== loading) return;
      rules = next.rules;
      loaded = true;
      els.sync.checked = next.sync;
      els.hint.textContent = next.sync
        ? "Turn off to work on a local copy. Other browsers keep their synced rules."
        : "Local to this browser. Turning sync on merges new rules with Chrome’s copy.";
      const paused = replacementCycles(rules);
      els.list.replaceChildren(...rules.map((rule) => row(rule, paused.has(rule.find))));
      preview();
    } catch {
      if (request !== loading) return;
      loaded = false;
      els.retry.hidden = false;
      report("Couldn’t load replacements.", true);
    } finally {
      if (request === loading) controls();
    }
  }

  async function update(work) {
    if (busy || !loaded) return;
    busy = true;
    controls();
    try {
      report(await work());
    } catch (error) {
      const message = /quota/i.test(error.message)
        ? "Chrome storage quota reached. Remove some rules or turn off replacement sync."
        : error.message || "Couldn’t save the change. Try again.";
      report(message, true);
    } finally {
      busy = false;
      await refresh();
    }
  }

  function persist(find, suggest) {
    return update(async () => {
      if (suggest === null) await store.removeReplacement(find);
      else await store.saveReplacement(find, suggest, editing?.suggest ?? null);
      els.form.inert = false;
      if (suggest !== null || editing?.find === find) edit(null);
      return suggest === null ? "Rule removed." : "Rule saved.";
    });
  }

  els.form.addEventListener("input", () => {
    if (loaded) report("");
    preview();
  });
  els.sync.addEventListener("change", () => {
    const enabled = els.sync.checked;
    update(async () => {
      await store.setReplacementSync(enabled);
      return enabled ? "Replacements merged with Chrome sync." : "Using a local copy on this browser.";
    });
  });
  els.importBtn.addEventListener("click", () => els.file.click());
  els.file.addEventListener("change", () => {
    const [file] = els.file.files ?? [];
    els.file.value = "";
    if (!file) return;
    update(async () => {
      const additions = parseReplacementFile(await file.text());
      const { added, skipped } = await store.importReplacements(additions);
      return `Imported ${added}. Skipped ${skipped} duplicate${skipped === 1 ? "" : "s"}.`;
    });
  });
  els.exportBtn.addEventListener("click", () => {
    const blob = new Blob([serializeReplacements(rules)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "proofly-replacements.json";
    anchor.click();
    URL.revokeObjectURL(url);
    report(`Exported ${rules.length} rule${rules.length === 1 ? "" : "s"}.`);
  });

  els.cancel.addEventListener("click", () => edit(null));
  els.form.addEventListener("submit", (event) => {
    event.preventDefault();
    const find = els.find.value.trim();
    const suggest = els.suggest.value.trim();
    if (!validReplacement(find, suggest)) {
      report("Enter two different words or phrases.", true);
      return;
    }
    if (!editing && rules.some((rule) => rule.find === find)) {
      report("This wording already has a rule. Choose Edit to change it.", true);
      return;
    }
    if (editing && !rules.some((rule) => rule.find === editing.find && rule.suggest === editing.suggest)) {
      report("This rule changed elsewhere. Cancel and select it again.", true);
      return;
    }
    persist(find, suggest);
  });
  els.retry.addEventListener("click", () => {
    report("");
    refresh();
  });
  store.onReplacementsChanged(refresh);
  return refresh();
}
