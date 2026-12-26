import { afterEach, expect, it, vi } from "vitest";
import options from "../options/options.html?raw";
import { initReplacementsPage } from "../ui/replacements-page.js";
import * as store from "../lib/replacements-store.js";
import { installChromeStorageStub } from "./helpers/chrome-storage.js";

afterEach(() => {
  document.body.replaceChildren();
  delete globalThis.chrome;
});

async function setup(sync = {}, overrides = {}) {
  installChromeStorageStub(sync);
  document.body.innerHTML = options.match(/<body>([\s\S]*)<\/body>/)[1];
  const els = {};
  for (const name of ["Form", "Find", "Suggest", "Cancel", "Save", "List", "Status", "Retry"]) {
    els[name.toLowerCase()] = document.getElementById("replacement" + name);
  }
  await initReplacementsPage({ els, store: { ...store, ...overrides } });
  return els;
}

it("renders terms as text, rejects duplicates and retains an edit after a failed write", async () => {
  const els = await setup({ "customReplacement:foo": "<strong>bar</strong>" });
  expect(els.list.textContent).toContain("<strong>bar</strong>");
  expect(els.list.querySelector("strong strong")).toBeNull();
  els.find.value = "foo";
  els.suggest.value = "other";
  els.save.click();
  expect(els.status.textContent).toContain("already");
  els.list.querySelector("button").click();
  els.suggest.value = "new wording";
  chrome.storage.sync.set.mockRejectedValueOnce(new Error("quota"));
  els.save.click();
  await vi.waitFor(() => {
    expect(els.status.textContent).toContain("Couldn’t save");
    expect(els.save.disabled).toBe(false);
  });
  expect(els.status.classList.contains("error")).toBe(true);
  expect(els.suggest.value).toBe("new wording");
  expect(els.list.textContent).toContain("<strong>bar</strong>");
  els.save.click();
  await vi.waitFor(() => expect(els.list.textContent).toContain("new wording"));
  expect(els.status.classList.contains("error")).toBe(false);
});

it("retries a failed initial load and validates the form", async () => {
  const loadReplacements = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue([]);
  const els = await setup({}, { loadReplacements });
  expect(els.retry.hidden).toBe(false);
  expect(els.save.disabled).toBe(true);
  els.retry.click();
  await vi.waitFor(() => expect(els.save.disabled).toBe(false));
  els.find.value = "foo";
  els.suggest.value = " foo ";
  els.save.click();
  expect(els.status.textContent).toContain("different");
  expect(chrome.storage.sync.set).not.toHaveBeenCalled();
});
