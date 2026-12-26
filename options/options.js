// options/options.js: thin wiring entry for the tabbed options page. All
// behaviour lives in the ui/*-page.js modules (deps-injected, like
// ui/library.js); this just binds the real DOM and the real stores.

import {
  addWords, clearDictionary, loadDictionary, loadDictionarySettings, onDictionaryChanged,
  onDictionarySettingsChanged, removeWord, setDictionarySyncEnabled,
} from "../lib/dictionary-store.js";
import { GitHubContentClient, discoverTokenRepos } from "../lib/github-content.js";
import { runSync } from "../lib/full-sync.js";
import {
  inspectSyncRecovery, loadRecoveryBackup, recoverNotesSync,
} from "../lib/notes-sync.js";
import {
  clearSyncDiagnostic, loadSyncDiagnostic, recordSyncError,
} from "../lib/sync-diagnostics.js";
import {
  clearSyncSettings, loadSyncSettings, onSyncSettingsChanged, publicApprovalFor,
  revokePublicSync, saveSyncSettings, setCredentialSync, validateSyncRepo,
} from "../lib/sync-settings.js";
import { initDictionaryPage } from "../ui/dictionary-page.js";
import { initDocumentsPage } from "../ui/documents-page.js";
import { listIndex, listNotes, mergeNotes } from "../lib/notes-store.js";
import { initSyncPage } from "../ui/sync-page.js";
import {
  loadWeirpackIndex, maxWeirpackFileBytes, onWeirpacksChanged, removeWeirpack, saveWeirpack,
} from "../lib/weirpack-store.js";
import {
  disableGitHubWeirpackSync, enableGitHubWeirpackSync, runWeirpackSync,
} from "../lib/weirpack-sync.js";
import {
  loadWeirpackSyncSettings, onWeirpackSyncSettingsChanged,
} from "../lib/weirpack-sync-settings.js";
import { validateWeirpack } from "../lib/weirpack-validator.js";
import { initWeirpackPage } from "../ui/weirpack-page.js";

import * as replacementsStore from "../lib/replacements-store.js";
import { initReplacementsPage } from "../ui/replacements-page.js";
import { initHarperRulesPage } from "../ui/harper-rules-page.js";
import { initSettingsTabs } from "../ui/settings-tabs.js";
import { initSitesPage } from "../ui/sites-page.js";
import { createSiteAccess } from "../lib/site-access.js";
import {
  loadProofingSettings, onProofingSettingsChanged, saveProofingSettings,
} from "../lib/proofing-settings-store.js";

const $ = (id) => document.getElementById(id);

let sitesReady;
const tabs = initSettingsTabs({
  tablist: $("settingsTabs"),
  onSelect(name) {
    if (name !== "sites") return;
    sitesReady ??= initSitesPage({
      els: {
        controls: $("siteControls"), list: $("siteList"), search: $("siteSearch"), count: $("siteCount"),
        empty: $("siteEmpty"), broad: $("siteBroad"), retry: $("sitesRetry"), status: $("sitesStatus"),
      },
      access: createSiteAccess(chrome),
    });
  },
});
// A sync problem shows a dot on the Sync & backup tab from any other tab.
new MutationObserver(() => tabs.setAttention("sync", !$("syncDiagnostic").hidden))
  .observe($("syncDiagnostic"), { attributes: true, attributeFilter: ["hidden"] });

initDictionaryPage({
  els: {
    search: $("dictSearch"),
    bulkInput: $("bulkInput"),
    bulkBtn: $("bulkBtn"),
    bulkReport: $("bulkReport"),
    list: $("wordList"),
    empty: $("dictEmpty"),
    meter: $("quotaMeter"),
    importFile: $("dictImportFile"),
    importBtn: $("importDictBtn"),
    exportBtn: $("exportDictBtn"),
    transferStatus: $("dictTransferStatus"),
    clearBtn: $("clearBtn"),
    syncToggle: $("dictSyncEnabled"),
    syncStatus: $("dictSyncStatus"),
  },
  store: {
    loadDictionary, loadDictionarySettings, addWords, removeWord, clearDictionary,
    setDictionarySyncEnabled, onDictionaryChanged, onDictionarySettingsChanged,
  },
});

initDocumentsPage({
  els: {
    count: $("docsCount"),
    importFile: $("docsImportFile"),
    importBtn: $("importDocsBtn"),
    exportBtn: $("exportDocsBtn"),
    status: $("docsTransferStatus"),
  },
  store: { listIndex, listNotes, mergeNotes },
  // Push imported notes to GitHub when sync is connected; otherwise the side
  // panel's scheduler picks them up from local storage on its next run.
  sync: async () => {
    const settings = await loadSyncSettings();
    if (!settings) return false;
    await runSync({ settings });
    return true;
  },
});

initWeirpackPage({
  els: {
    file: $("weirpackFile"),
    importBtn: $("importWeirpackBtn"),
    status: $("weirpackStatus"),
    list: $("weirpackList"),
    empty: $("weirpackEmpty"),
    syncWrap: $("weirpackSyncWrap"),
    syncToggle: $("weirpackSyncEnabled"),
    syncStatus: $("weirpackSyncStatus"),
  },
  store: {
    loadWeirpackIndex, saveWeirpack, removeWeirpack, onWeirpacksChanged,
    maxWeirpackFileBytes,
  },
  githubSettingsStore: { loadSyncSettings, onSyncSettingsChanged },
  syncModeStore: { loadWeirpackSyncSettings, onWeirpackSyncSettingsChanged },
  syncActions: {
    enable: enableGitHubWeirpackSync,
    disable: disableGitHubWeirpackSync,
    sync: runWeirpackSync,
  },
  validate: validateWeirpack,
});

initSyncPage({
  els: {
    createRepo: $("createRepoLink"),
    createToken: $("createTokenLink"),
    setup: $("syncSetup"),
    token: $("syncToken"),
    syncCredentials: $("syncCredentials"),
    credentialHint: $("credentialHint"),
    repoWrap: $("syncRepoWrap"),
    repoSelect: $("syncRepo"),
    publicWarning: $("publicSyncWarning"),
    publicTarget: $("publicSyncTarget"),
    publicName: $("publicSyncName"),
    publicInput: $("publicSyncInput"),
    cancelPublic: $("cancelPublicSync"),
    confirmPublic: $("confirmPublicSync"),
    publicActive: $("publicSyncActive"),
    revokePublic: $("revokePublicSync"),
    connected: $("syncConnected"),
    syncNow: $("syncNowBtn"),
    disconnect: $("disconnectSyncBtn"),
    status: $("syncStatus"),
    diagnostic: $("syncDiagnostic"),
    diagnosticMessage: $("syncDiagnosticMessage"),
    technicalText: $("syncTechnicalText"),
    resolve: $("resolveSyncBtn"),
    downloadBackup: $("downloadSyncBackupBtn"),
    recovery: $("syncRecovery"),
    recoverySummary: $("syncRecoverySummary"),
    recoveryChoices: $("syncRecoveryChoices"),
    recoveryConfirm: $("syncRecoveryConfirm"),
    recoveryWarning: $("syncRecoveryWarning"),
    repair: $("repairSyncBtn"),
    useGitHub: $("useGitHubSyncBtn"),
    useLocal: $("useLocalSyncBtn"),
    closeRecovery: $("closeSyncRecoveryBtn"),
    cancelRecovery: $("cancelSyncRecoveryBtn"),
    confirmRecovery: $("confirmSyncRecoveryBtn"),
  },
  settingsStore: {
    loadSyncSettings,
    saveSyncSettings,
    setCredentialSync,
    clearSyncSettings,
    onSyncSettingsChanged,
    publicApprovalFor,
    revokePublicSync,
    validateSyncRepo,
  },
  discoverRepos: (token) => discoverTokenRepos(token),
  makeClient: (settings) => new GitHubContentClient(settings),
  runSync,
  inspectSyncRecovery,
  recoverNotesSync,
  diagnosticStore: { loadSyncDiagnostic, recordSyncError, clearSyncDiagnostic },
  recoveryStore: { loadRecoveryBackup },
});

initReplacementsPage({
  els: {
    form: $("replacementForm"), find: $("replacementFind"), suggest: $("replacementSuggest"),
    save: $("replacementSave"), cancel: $("replacementCancel"), status: $("replacementStatus"),
    list: $("replacementList"), retry: $("replacementRetry"),
    preview: $("replacementPreview"), sync: $("replacementSync"), hint: $("replacementHint"),
    file: $("replacementFile"), importBtn: $("replacementImport"), exportBtn: $("replacementExport"),
  },
  store: replacementsStore,
});

initHarperRulesPage({
  els: {
    preferences: $("writingPreferences"), dialect: $("ruleDialect"),
    oxford: $("ruleOxford"), example: $("oxfordExample"),
    advanced: $("advancedRules"), summary: $("ruleSummary"),
    search: $("ruleSearch"), nav: $("ruleNav"), list: $("ruleList"),
    head: $("ruleHead"), title: $("ruleTitle"), description: $("ruleDescription"),
    count: $("ruleCount"), reset: $("ruleReset"), status: $("ruleStatus"), retry: $("ruleRetry"),
  },
  store: { loadProofingSettings, onProofingSettingsChanged, saveProofingSettings },
  loadRules: () => chrome.runtime.sendMessage({ type: "harper:rules" }),
});
