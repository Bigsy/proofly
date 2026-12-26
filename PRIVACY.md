# Proofly Privacy Policy

Last updated: December 26, 2026

Proofly is a Chrome extension for private, on-device proofreading. The extension
does not operate a server, does not sell user data, and does not use user data
for advertising.

## What Proofly Processes

Proofly processes the text you type or paste into its side-panel editor. If you
enable Proofly on a website, it also processes text from the focused editable
field on that site so it can show proofreading suggestions and apply fixes.
Website proofreading is off by default and must be enabled per site by the user.

Proofreading uses the packaged Harper 3.2.0 WebAssembly engine. It runs locally
inside the extension and makes no network request. Rewriting uses Chrome's
built-in on-device Rewriter API only after the user explicitly chooses a
rewrite action. Proofly does not send proofreading or rewriting text to Proofly
servers.

Proofly stores the following data in Chrome extension storage:

- Notes you create in the Docs library. Pins stay in this browser profile. Optional Trash is off by default.
  When enabled, it keeps a local copy of notes you delete in this browser.
  Copies expire after 30 days and are removed when the side panel or Trash
  next opens. You can erase them sooner. Trash is excluded from sync and
  exports. Restoring a copy creates a new note subject to your sync settings.
- A custom dictionary of words you choose to suppress.
- Custom replacement rules, including the words or phrases to find and
  suggest. These sync through Chrome by default, separately from your
  dictionary. Turn off **Sync replacements with Chrome** to use a local
  copy. Existing synced copies remain. Turning sync back on merges new
  rules. Exporting creates a plain JSON file of the active rules.
  The extension matches them locally and sends only matching suggestions
  to the content script on an enabled site.
- Harper Weirpack archives you choose to import.
- Saved custom rewrite prompts and local preferences for rewrite preview
  and Developer mode in notes.
- Proofreading dialect and per-rule preferences (synced through Chrome).
- Enabled sites and the proofreading level you choose for each site. These
  preferences can sync through Chrome. Settings → Sites shows local Chrome
  permissions alongside your synced sites so you can review or revoke them.
- Local sync history for each GitHub repository and branch you use, including
  file revisions and deletion timestamps.
- Optional GitHub sync settings, if you enable notes sync.

## Optional GitHub Notes Sync

Notes sync is off by default. If you enable it, Proofly sends note files and
their index to the GitHub repository you choose. If you also enable GitHub
Weirpack sync, Proofly sends the archives and their index to the same repo.
Proofly uses your GitHub personal access token to list accessible repositories,
check the selected repository and sync its contents.

Use a private repository for personal writing. Anyone can read files in a
public repository, including versions retained in Git history. Changing a
repository to public can expose existing uploads immediately. Proofly checks
visibility before sync and recovery. Public sync requires explicit confirmation
in each Chrome profile. The approval stays in local extension storage and is
specific to the connection, repository and branch. You can revoke it in
**Settings → Sync & backup**. This leaves existing files and history on GitHub.

New connections keep the token and repository settings in this Chrome
profile by default. **Sync GitHub credentials across devices** shares them
through Chrome sync. Existing synced connections keep sharing credentials
until you turn this off. Turning it off keeps a local copy and removes the
shared credentials, so other browsers using them will need to reconnect.

The token is stored in plaintext in either mode. Proofly restricts its local and sync storage areas
to trusted extension pages and the service worker. Website content scripts
receive only the dictionary words, proofing settings, and adapter flags needed
for in-page proofreading; they cannot read notes, imported Weirpacks, or GitHub
sync settings. This restriction does not encrypt the Chrome profile, so anyone
with profile access may still be able to read extension storage. Use a
fine-grained GitHub token scoped only to the notes repository with Contents
read/write access.

Disconnecting GitHub sync removes the saved token from Proofly and keeps your
local notes. It does not delete notes already stored in the GitHub repository.

## Data Sharing

Proofly does not share your proofreading or rewriting text with Proofly servers.
Proofly sends your token to GitHub during setup and sync. GitHub receives note
data and, if enabled separately, Weirpacks when you sync them.

Chrome may sync extension storage, such as your custom dictionary, replacement rules, custom
prompts, proofreading preferences, imported Weirpacks, enabled-site list, and
GitHub credentials when sharing is enabled, between Chrome profiles signed in to the same Google account
according to your Chrome sync settings.

## Permissions

Proofly requests only the Chrome extension permissions needed to provide its
features:

- `sidePanel`: opens the proofreading editor in Chrome's side panel.
- `offscreen`: hosts the single packaged Harper worker used for local linting.
- `storage` and `unlimitedStorage`: stores notes, settings, dictionary entries,
  imported Weirpacks, prompts, enabled-site intent, and sync state.
- `scripting`: injects the proofreading content script into sites you explicitly
  enable.
- `activeTab`: identifies the current tab for the toolbar menu and side-panel
  actions.
- Optional host permissions are requested when you enable a site. You can also
  grant access to synced sites together or allow access to all sites from the
  popup. Proofly requests no broad access at install and runs only on sites
  you enable, even if you grant broader access.

## Limited Use

Proofly's use of information received from Chrome APIs adheres to the Chrome Web
Store User Data Policy, including the Limited Use requirements. Data accessed by
Proofly is used only to provide Proofly's proofreading, notes, dictionary,
settings, site opt-in, and optional sync features.

## Changes

Updates to this policy will be published on this page, and the date above will
be updated.
