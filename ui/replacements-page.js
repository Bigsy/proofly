import { MAX_FIND, MAX_SUGGEST, validReplacement } from "../lib/replacements.js";

export function initReplacementsPage({ els, store }) {
  els.find.maxLength = MAX_FIND;
  els.suggest.maxLength = MAX_SUGGEST;
  let rules = [];
  let editing = null;
  let loading = 0;
  let busy = false;

  function report(message, error = false) {
    els.status.textContent = message;
    els.status.classList.toggle("error", error);
  }

  function edit(rule) {
    editing = rule;
    els.find.value = rule?.find ?? "";
    els.suggest.value = rule?.suggest ?? "";
    els.find.readOnly = !!rule;
    els.save.textContent = rule ? "Save" : "Add rule";
    els.cancel.hidden = !rule;
    report("");
    (rule ? els.suggest : els.find).focus();
  }

  function row(rule) {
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
    return item;
  }

  async function refresh() {
    const request = ++loading;
    els.retry.hidden = true;
    try {
      const next = await store.loadReplacements();
      if (request !== loading) return;
      rules = next;
      els.list.replaceChildren(...rules.map(row));
      els.list.inert = busy;
      els.save.disabled = busy;
    } catch {
      if (request !== loading) return;
      els.save.disabled = true;
      els.list.inert = true;
      els.retry.hidden = false;
      report("Couldn’t load replacements.", true);
    }
  }

  async function persist(find, suggest) {
    if (busy) return;
    busy = true;
    els.form.inert = true;
    els.list.inert = true;
    try {
      if (suggest === null) await store.removeReplacement(find);
      else await store.saveReplacement(find, suggest);
      els.form.inert = false;
      if (suggest !== null || editing?.find === find) edit(null);
      report(suggest === null ? "Rule removed." : "Rule saved.");
    } catch {
      report("Couldn’t save the change. Check Chrome sync storage and try again.", true);
    } finally {
      busy = false;
      els.form.inert = false;
      els.list.inert = !els.retry.hidden;
      els.save.disabled = !els.retry.hidden;
    }
  }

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
