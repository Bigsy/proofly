// The Sites tab owns no browsing data. It renders the user's site choices
// and Chrome's host grants, including sites waiting for access here.
import { SITE_PREFERENCE_MODES } from "../lib/site-preferences.js";

const labels = {
  all: "All suggestions", essentials: "Essentials", spelling: "Spelling only", developer: "Developer mode",
};

export function initSitesPage({ els, access }) {
  let rows = [];
  let revision = 0;
  let busy = false;

  function report(message, failed = false) {
    els.status.textContent = message;
    els.status.classList.toggle("error", failed);
  }

  function button(text, name, action, { confirm = false } = {}) {
    const node = document.createElement("button");
    node.type = "button";
    node.className = confirm ? "btn btn--danger" : "btn";
    function reset() {
      node.textContent = text;
      node.setAttribute("aria-label", name);
      node.classList.remove("btn--confirm");
    }
    reset();
    node.addEventListener("blur", reset);
    node.addEventListener("keydown", (event) => { if (event.key === "Escape") reset(); });
    node.addEventListener("click", () => {
      if (confirm && !node.classList.contains("btn--confirm")) {
        node.focus();
        node.classList.add("btn--confirm");
        node.textContent = "Confirm";
        node.setAttribute("aria-label", `Confirm: ${name}`);
        return;
      }
      reset();
      change(action);
    });
    return node;
  }

  function row({ pattern, intended, granted, mode }) {
    const origin = pattern.slice(0, -2);
    const item = document.createElement("li");
    item.className = "site-row";
    const info = document.createElement("div");
    info.className = "site-row__info";
    const name = document.createElement("strong");
    name.textContent = origin;
    const status = document.createElement("span");
    status.className = "site-row__state muted";
    status.textContent = !intended ? "Permission only" : granted ? "Active here" : "Needs access";
    status.classList.toggle("site-row__state--active", intended && granted);
    info.append(name, status);
    item.append(info);

    if (intended) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", `Proofreading level for ${origin}`);
      for (const value of SITE_PREFERENCE_MODES) select.add(new Option(labels[value] ?? value, value));
      select.value = mode;
      select.addEventListener("change", () => change(async () => {
        await access.setMode(pattern, select.value);
        return `Saved the proofreading level for ${origin}.`;
      }));
      item.append(select);
      if (!granted) {
        item.append(button("Activate", `Activate ${origin}`, async () => {
          const allowed = await access.activate(pattern);
          return allowed ? `Activated ${origin}.` : "Access was not granted. You can try again.";
        }));
      }
    }
    const label = intended ? "Remove" : "Revoke";
    item.append(button(label, `${label} ${origin}`, async () => {
      await access.remove(pattern);
      return intended ? `Removed ${origin} from your synced sites.` : `Revoked access to ${origin}.`;
    }, { confirm: true }));
    return item;
  }

  function draw() {
    const query = els.search.value.trim().toLowerCase();
    const shown = rows.filter(({ pattern }) => pattern.includes(query));
    const focus = els.list.contains(document.activeElement) && document.activeElement.getAttribute("aria-label");
    els.count.textContent = query ? `${shown.length} of ${rows.length}` : `${rows.length} ${rows.length === 1 ? "site" : "sites"}`;
    els.list.replaceChildren(...shown.map(row));
    els.empty.hidden = !!shown.length;
    els.empty.textContent = rows.length ? "No sites match your search." : "No sites yet. Open a website and enable Proofly from the toolbar.";
    if (focus) {
      const next = [...els.list.querySelectorAll("[aria-label]")].find((node) => node.getAttribute("aria-label") === focus);
      (next ?? els.search).focus({ preventScroll: true });
    }
  }

  async function refresh() {
    if (busy) return;
    const request = ++revision;
    try {
      const data = await access.list();
      if (revision !== request) return;
      rows = data.rows;
      els.broad.hidden = !data.broad;
      els.retry.hidden = true;
      draw();
    } catch {
      if (revision !== request) return;
      els.retry.hidden = false;
      report("Couldn’t load site access. Try again.", true);
    }
  }

  async function change(action) {
    if (busy) return;
    busy = true;
    revision++;
    els.controls.inert = true;
    try {
      // Start permission requests synchronously inside the trusted click.
      report(await action());
    } catch (error) {
      report(error.message || "Couldn’t update this site. Try again.", true);
    } finally {
      busy = false;
      els.controls.inert = false;
      await refresh();
    }
  }

  els.broad.append(button("Revoke all-sites access", "Revoke all-sites access", async () => {
    if (!await access.revokeBroad()) throw new Error("Chrome could not revoke all-sites access.");
    return "All-sites access revoked. Activate individual sites as needed.";
  }, { confirm: true }));
  els.retry.addEventListener("click", () => { report(""); refresh(); });
  els.search.addEventListener("input", draw);
  access.watch(refresh);
  return refresh();
}
