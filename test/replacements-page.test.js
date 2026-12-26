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
  for (const name of ["Form", "Find", "Suggest", "Cancel", "Save", "List", "Status", "Retry", "Preview", "Sync", "Hint", "File"]) {
    els[name.toLowerCase()] = document.getElementById("replacement" + name);
  }
  els.importBtn = document.getElementById("replacementImport");
  els.exportBtn = document.getElementById("replacementExport");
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
    expect(els.status.textContent).toContain("quota");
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
  const loadReplacementState = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue({ rules: [], sync: true });
  const els = await setup({}, { loadReplacementState });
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

it("previews literal wording safely and explains a loop before saving", async () => {
  const els = await setup({ "customReplacement:email": "e-mail" });
  const input = () => els.suggest.dispatchEvent(new Event("input", { bubbles: true }));
  els.find.value = "e-mail";
  els.suggest.value = "<b>email</b>";
  input();
  expect(els.preview.querySelector("ins").textContent).toBe("<b>email</b>");
  expect(els.preview.querySelector("b")).toBeNull();
  els.suggest.value = "email";
  input();
  expect(els.preview.textContent).toContain("loop");
  els.save.click();
  await vi.waitFor(() => expect(els.status.textContent).toContain("loop"));
  expect(els.preview.hidden).toBe(true);
  expect(chrome.storage.sync.set).not.toHaveBeenCalled();
  await chrome.storage.sync.set({ "customReplacement:e-mail": "email" });
  await vi.waitFor(() => expect(els.list.querySelectorAll(".replacement-paused")).toHaveLength(2));
});

it("warns about a phrase reversal, pauses synced conflicts and resumes after editing", async () => {
  const els = await setup({ "customReplacement:email": "e-mail" });
  els.find.value = "e-mail address";
  els.suggest.value = "email address";
  els.suggest.dispatchEvent(new Event("input", { bubbles: true }));
  expect(els.preview.textContent).toContain("loop");
  els.save.click();
  await vi.waitFor(() => expect(els.status.textContent).toContain("loop"));
  expect(chrome.storage.sync.set).not.toHaveBeenCalled();
  await chrome.storage.sync.set({ "customReplacement:e-mail address": "email address" });
  await vi.waitFor(() => expect(els.list.querySelectorAll(".replacement-paused")).toHaveLength(2));
  els.list.querySelector('[aria-label="Edit replacement for e-mail address"]').click();
  els.suggest.value = "contact address";
  els.save.click();
  await vi.waitFor(() => expect(els.list.querySelectorAll(".replacement-paused")).toHaveLength(0));
  expect(els.list.textContent).toContain("contact address");
});
