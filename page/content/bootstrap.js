// page/content/bootstrap.js — the registered content script. Chrome injects
// registered content scripts as CLASSIC scripts (never ES modules), so this
// is a trampoline into the real, module-based entry. The dynamic
// import() only resolves because page/content/* (and the lib/ + ui/ modules
// it imports) are web_accessible_resources — that's the sole reason the WAR
// manifest entry exists; don't "simplify" either away.
//
// The WAR entry does NOT set use_dynamic_url (tempting as fingerprinting
// resistance): with it on, getURL() here returns the dynamic GUID origin
// and Chrome fails the module fetch outright ("Failed to fetch dynamically
// imported module…", verified on Beta 150, 2026-06-10). Static URLs make the
// files probeable by any page — the same trade every overlay extension ships.
//
// The guard covers the enable flow's double delivery: the SW both registers
// this script (future page loads) and executeScript()s it into already-open
// tabs — a tab can get both. The module exposes an explicit restart hook so an
// already-open tab can be re-enabled after teardown without a cache-busting
// import.
(async () => {
  if (window.__prooflyPageLoaded || window.__prooflyPageLoading) return;
  window.__prooflyPageLoading = true;
  // An enabled site can change level or lose access between the guard's
  // storage read and the module installing its permanent listener.
  const pending = [];
  const collect = (message) => {
    if (message?.type === "proofly:page-storage:site-preference-changed"
      || message?.type === "proofly:teardown") pending.push(message);
  };
  chrome.runtime.onMessage.addListener(collect);
  try {
    const response = await chrome.runtime.sendMessage({ type: "proofly:site-guard" });
    if (response?.allowed !== true) return;
    const module = await import(chrome.runtime.getURL("page/content/index.js"));
    window.__prooflyPageLoaded = module.restartProoflyPage(response.developerMode, pending);
  } catch {
    // An invalidated extension or a failed import leaves the frame inert.
  } finally {
    chrome.runtime.onMessage.removeListener(collect);
    window.__prooflyPageLoading = false;
  }
})();
