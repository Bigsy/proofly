import { afterEach, expect, it } from "vitest";
import { initSettingsTabs } from "../ui/settings-tabs.js";

afterEach(() => {
  document.body.replaceChildren();
  history.replaceState(null, "", "/");
});

function mount() {
  document.body.innerHTML = `
    <div id="tabs" role="tablist">
      ${["rules", "dictionary", "sync"].map((name) => `
        <button type="button" role="tab" data-tab="${name}" aria-controls="panel-${name}">${name}</button>`).join("")}
    </div>
    <section id="panel-rules"></section>
    <section id="panel-dictionary"></section>
    <section id="panel-sync"></section>`;
  return initSettingsTabs({ tablist: document.getElementById("tabs") });
}

const tab = (name) => document.querySelector(`[data-tab="${name}"]`);
const panel = (name) => document.getElementById(`panel-${name}`);

it("opens the first tab without touching an empty hash", () => {
  const tabs = mount();
  expect(tabs.current).toBe("rules");
  expect(panel("rules").hidden).toBe(false);
  expect(panel("dictionary").hidden).toBe(true);
  expect(tab("dictionary").tabIndex).toBe(-1);
  expect(location.hash).toBe("");
});

it("opens the tab named in the hash and records clicks in it", () => {
  history.replaceState(null, "", "#dictionary");
  const tabs = mount();
  expect(tabs.current).toBe("dictionary");
  tab("sync").click();
  expect(tabs.current).toBe("sync");
  expect(tab("sync").getAttribute("aria-selected")).toBe("true");
  expect(panel("sync").hidden).toBe(false);
  expect(location.hash).toBe("#sync");
});

it("follows in-page hash links and ignores unknown names", () => {
  const tabs = mount();
  history.replaceState(null, "", "#sync");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(tabs.current).toBe("sync");
  history.replaceState(null, "", "#nope");
  window.dispatchEvent(new HashChangeEvent("hashchange"));
  expect(tabs.current).toBe("sync");
});

it("moves with arrow keys, Home and End", () => {
  const tabs = mount();
  tab("rules").focus();
  const press = (key) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
  press("ArrowRight");
  expect(tabs.current).toBe("dictionary");
  expect(document.activeElement).toBe(tab("dictionary"));
  press("End");
  expect(tabs.current).toBe("sync");
  press("ArrowRight");
  expect(tabs.current).toBe("rules");
  press("ArrowLeft");
  expect(tabs.current).toBe("sync");
  press("Home");
  expect(tabs.current).toBe("rules");
});

it("marks a tab for attention", () => {
  const tabs = mount();
  tabs.setAttention("sync", true);
  expect(tab("sync").hasAttribute("data-attention")).toBe(true);
  tabs.setAttention("sync", false);
  expect(tab("sync").hasAttribute("data-attention")).toBe(false);
});
