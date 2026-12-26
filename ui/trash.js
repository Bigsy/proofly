// Only metadata is needed to browse local recoverable notes.
export function initTrash({ els, store, onRestore }) {
  async function refresh() {
    try {
      const { enabled, entries } = await store.loadTrash();
      els.toggle.checked = enabled;
      els.toggle.disabled = false;
      els.summary.textContent = entries.length ? `Trash (${entries.length})` : "Trash";
      els.list.replaceChildren(...entries.map(row));
      els.status.textContent = enabled && !entries.length ? "Trash is empty." : "";
    } catch {
      els.status.textContent = "Couldn't read Trash. Reopen to retry.";
    }
  }

  function row({ id, title, deletedAt }) {
    const item = document.createElement("div");
    item.className = "trash__row";
    const label = document.createElement("span");
    label.className = "trash__title";
    label.textContent = title;
    const date = document.createElement("small");
    date.textContent = `Deleted ${new Date(deletedAt).toLocaleDateString()}`;
    label.append(date);
    item.append(label);
    for (const restore of [true, false]) {
      const button = document.createElement("button");
      button.className = "btn btn--sm";
      button.type = "button";
      const action = restore ? "Restore" : "Erase";
      button.textContent = action;
      button.addEventListener("blur", () => { button.textContent = action; });
      button.addEventListener("click", async () => {
        if (!restore && button.textContent === action) {
          button.textContent = "Confirm erase";
          return;
        }
        for (const b of item.querySelectorAll("button")) b.disabled = true;
        try {
          await store.removeFromTrash(id, { restore });
          if (restore) await onRestore();
          await refresh();
          els.status.textContent = restore ? "Restored as a new note." : "Erased from Trash.";
          els.summary.focus();
        } catch {
          await refresh();
          els.status.textContent = "Couldn't update Trash. Check the list and try again.";
        }
      });
      item.append(button);
    }
    return item;
  }

  els.toggle.addEventListener("change", async () => {
    els.toggle.disabled = true;
    try {
      await store.setTrashEnabled(els.toggle.checked);
      await refresh();
    } catch {
      await refresh();
      els.status.textContent = "Couldn't save your Trash preference. Try again.";
    }
  });
  els.details.addEventListener("toggle", () => { if (els.details.open) refresh(); });
  refresh();
  return { refresh };
}
