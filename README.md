# Proofly
Get from store: https://chromewebstore.google.com/detail/proofly/amocofppfkjehinocjhanjcpeogaepcf?authuser=0&hl=en-GB
<p align="center">
  <img src="store/marquee-1400x560.png" alt="Proofly — private, on-device proofreading" width="100%">
</p>

**Proofly** is a Chrome extension for **private, on-device proofreading**,
powered by the packaged **Harper 3.2.0** English proofing engine. It puts an
editor pane in the browser **side panel** — you type, and grammar, spelling,
punctuation, capitalization, usage and style feedback comes back in real time
without downloading an AI model. It also **spell checks ordinary websites**:
turn Proofly on for a site and the same engine checks the fields you type in
right on the page — wavy underlines under the typos, one-click fixes. Proofly
distinguishes automatic **fixes** from informational **writing suggestions**
that Harper cannot apply. Everything runs **client-side**; your text never
leaves the device unless you explicitly turn on optional sync to your own
GitHub repo.

Proofreading—including spelling—is always handled by Harper. Gemini Nano is
used only by the optional Rewrite feature when Chrome's built-in Rewriter API
is enabled.

<p align="center">
  <img src="store/screenshot-1-editor-1280x800.png" width="49%" alt="Editor with live wavy underlines as you type">
  <img src="store/screenshot-4-website-1280x800.png" width="49%" alt="Spell checking a comment box on an ordinary website — wavy underlines and a one-click fix popup">
</p>
<p align="center">
  <img src="store/screenshot-2-corrections-1280x800.png" width="49%" alt="Corrections list with one-click Apply buttons">
  <img src="store/screenshot-3-library-1280x800.png" width="49%" alt="Built-in notes library with search and export">
</p>

## Features

- **Proofread on any website (per-site opt-in)** — enable Proofly for a site
  from the toolbar menu and it proofreads the field you're typing in, right on
  the page: wavy underlines under the errors, click one for a popup with the
  replacement and an **Apply fix** action, or a category and explanation when
  Harper is offering advice rather than an edit. Works on plain `<textarea>`s, text
  `<input>`s, and simple `contenteditable` textbox editors such as Slack's
  message composer.
  On an enabled site, use **Proofreading level** in the toolbar menu to show
  **All suggestions**, **Essentials** (spelling, grammar and punctuation),
  **Spelling only** or [**Developer mode**](#developer-mode). These filters apply to the suggestions your global
  rules allow. They sync through Chrome and leave the notes editor unchanged.
  Off everywhere by default — see
  [Proofread on any website](#proofread-on-any-website-per-site-opt-in) below.
- **Notes library ("Docs")** — Proofly is multi-note. The first thing you see is
  a library of saved notes (title, snippet, "Edited X ago", and a per-card "…"
  menu); opening one — or starting a new one — drops you into the editor with a
  **back arrow** to return. Notes **auto-save** as you type (and on Back), and the
  library supports **full-text search** and **Export** (`.txt`). Search
  checks titles and previews first, then shows excerpts for matches deeper
  in the text. If saving fails, Proofly keeps your draft open for retry.
  With no stored notes,
  Proofly skips the library and opens a blank editor. Notes live on-device in
  `chrome.storage.local` unless you enable optional GitHub sync.
- **Pin notes** — click the pin on a Docs card to keep it above recent
  notes and at the top of matching search results. Click again to unpin.
  Pins stay in this browser and leave edit times unchanged.
- **Find and replace** — in an open note, click the magnifying glass or
  press ⌘F / Ctrl+F. A single line of selected text fills the search field.
  Use Enter and Shift+Enter to move through matches, **Aa** to match case
  and Esc to close. **Replace** changes one match. **Replace all** changes
  every match in this note in one undoable edit. Leave the replacement
  empty to delete matches. Both fields use literal text, including in code.
- **Trash** — in Docs, open **Trash** and turn on **Keep deleted notes here
  for 30 days** to retain notes you delete in this browser. This is off by
  default. Restore creates a new note, which syncs like any other note.
  Erase permanently removes a copy from Trash. Turning retention off affects
  future deletions. Trash is local and excluded from exports and sync.
- **Optional notes sync** — sync the Docs library between computers through a
  GitHub repository you control. Use a private repo and a fine-grained token scoped to
  that one repo with **Contents: read/write**. No OAuth, no extra extension
  host permissions, no Proofly server, and no sync unless you paste a token in
  Settings.
- **Side-panel editor** that proofreads automatically as you type.
- **Packaged offline engine** — Harper and its WebAssembly runtime ship inside
  the extension. Proofreading needs no account, network request, Chrome AI
  flag, or model download.
- **Inline wavy underlines** — issues are underlined right in the editor. A fix
  popup offers the replacement; an advice popup shows its friendly category
  and full explanation without striking through the source text. **Dismiss for
  now** removes just that occurrence's underline without persisting it; outside
  click and Escape only close the popup.
- **Multiple suggestions** — where Harper offers alternatives, choose the one
  you want before Apply or Apply all. Informational writing suggestions remain
  visible with their explanation but are never presented as deletions or
  included in Apply all.
- **Corrections dropdown** — a collapsible result list with separate counts for
  corrections and writing suggestions. Fix cards retain original → suggestion,
  friendly category badges, explanations, and per-item **Apply**; advice cards
  contain context and an explanation but no fake replacement or Apply action.
  **Apply all corrections** is disabled when the result contains advice only.
- **Writing preferences** — open Settings → Proofreading to choose your
  English dialect and Oxford comma style, check spelling and repeated words,
  expand contractions or flag profanity. Expand **Advanced rules** to search
  the full Harper catalogue or browse by category. **Opt-in checks** collects
  the rules Harper ships switched off, and **Your changes** lists the rules
  you've moved away from the default; reset one rule or all of them.
  Harper's either/or rules (Oxford comma, pled/pleaded, snuck/sneaked,
  vicious circle/cycle) appear as one choice, since Harper gives
  contradictory suggestions when more than one is on.
  Choices sync through Chrome and apply to notes and enabled
  websites. `AvoidCurses` is off by default, so swearing is not censored.
  Non-spelling suggestions offer **Turn off “Rule name”** in the **⋯** menu.
  A brief confirmation offers **Undo**; rules can also be re-enabled in Settings.
  Spelling suggestions keep **Add to dictionary** without a rule-disable action.
  `LongSentences` remains locked off to keep whole-sentence advice from hiding
  useful fixes.
- **Custom replacements** — add a pair such as `Github` → `GitHub` or
  `alot` → `a lot` in **Settings → Proofreading**. Proofly suggests the
  change for exact, case-sensitive words or phrases. Choose Apply or Apply
  all to accept it. Edit a suggestion or remove its rule in Settings.
  When matches overlap, the earliest custom match wins, with the longest
  phrase winning ties. Custom matches take priority over Harper. Proofly also
  respects the spelling and capitalisation of the preferred phrase.
  These rules apply to notes and sites using All suggestions or Developer
  mode. A live preview shows the proposed change before you save.
  Proofly checks for loops when you save or import rules. This includes
  a word rule that undoes a phrase rule, such as `email` → `e-mail` and
  `e-mail address` → `email address`. If conflicting rules arrive through
  Chrome sync or were saved in an older version, they appear as **Paused**
  until you edit or remove one of them. Other rules stay active.

  **Sync replacements with Chrome** is on by default and independent of
  dictionary sync. Switch it off to work on a browser-only copy. Existing
  synced rules stay on other devices. Switching it back on merges new
  rules. Local removals do not remove synced entries. If the same phrase
  has two suggestions, the merge stops and your local copy stays active.
  Edit the local rule to match the synced one or remove it before retrying.

  **Export JSON** downloads the active rules as `proofly-replacements.json`.
  **Import JSON** adds rules from a previous export, skips identical pairs
  and rejects the whole import if any rule is invalid, conflicts or creates
  a loop. Imports use the currently selected storage mode.
- **English dialect setting** — Auto follows the browser locale (falling back
  to American), or choose American, British, Australian, Canadian, or Indian.
- **Rewrite (tone) dropdown** — rewrites the whole editor text with Chrome's
  **Rewriter API**, powered by its on-device Gemini Nano model: _More formal_,
  _More casual_, _Shorter_, _Longer_. By default Rewrite replaces the text
  immediately. Turn on **Preview rewrites before applying** in the dropdown
  to compare the original and suggestion first. Changed words are highlighted
  for shorter texts. Choose **Accept rewrite** to apply it or **Reject** (Esc)
  to keep the original. Accepted rewrites support **Undo** (⌘Z or Ctrl+Z).
  Gemini Nano is not used for proofreading or spelling.
  The dropdown only appears when the flag-gated Rewriter API is present and
  available (see Setup below); on builds without it, Proofly simply doesn't
  show the feature.
- **Custom rewrite prompts** — save your own free-form instructions
  ("more diplomatic", "as a haiku") via **New custom prompt…** in the Rewrite
  dropdown; they appear as buttons alongside the presets. Saving an existing
  name overwrites it (that's how you edit one); the **×** next to each deletes
  it. Prompts live in `chrome.storage.sync`, so they follow you across
  signed-in Chromes. Free-form instructions can occasionally produce off-task
  output — Undo covers that too.
- **Custom dictionary** — teach Proofly words it should stop flagging (names,
  jargon, product terms). Every suggestion popup — in the side panel and on
  opted-in pages — and every correction card offers **Add to dictionary** for
  single-word spelling complaints; one click suppresses *every* instance of
  the word, instantly, without re-proofreading. Bulk management (search, add
  one, paste many, import/export text files, remove, clear all, and sync status) lives on the
  **options page** — *Manage dictionary…* in the toolbar menu or the side
  panel's Options. Chrome sync is on by default, so saved words follow you
  across signed-in Chromes without setup; it can be switched off for a
  browser-only dictionary. See
  [Custom dictionary](#custom-dictionary) below for matching rules and limits.

## Requirements

| Need | Detail |
| --- | --- |
| Browser | **Chrome 141+**, desktop only |
| OS | Windows, macOS, Linux, or ChromeOS |
| Proofreading | Packaged Harper 3.2.0; works offline immediately; runtime is about 20 MiB installed |
| Rewrite (optional) | Chrome's flag-gated Rewriter API, backed by its on-device Gemini Nano model |

> Not supported on Android, iOS, or non–Chromebook Plus ChromeOS.

## Setup

### 1. Optional: enable Chrome rewriting

Harper proofreading—including spelling—needs no flags or AI model. For the
optional **Rewrite** dropdown and custom prompts, enable these at
`chrome://flags`, then relaunch Chrome:

- `chrome://flags/#rewriter-api-for-gemini-nano` → **Enabled**
- `chrome://flags/#writer-api-for-gemini-nano` → **Enabled**

Without those flags the dropdown stays hidden and all Harper proofreading,
notes, dictionary, and site features continue to work.

### 2. Load the extension

1. Go to `chrome://extensions`.
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder.
4. Click the extension's toolbar icon — a small menu opens. Choose **Open
   side panel** for the editor, or **Enable Proofly on this site** to turn on
   in-page proofreading for the current site.

### 3. First run

Start typing. The first lint initializes the packaged Harper worker locally;
later lints reuse that one extension-owned worker.

## Proofread on any website (per-site opt-in)

The in-page feature brings the same on-device proofreading to text fields on
ordinary websites. It is **off everywhere by default** and enabled one site at
a time:

1. Click the toolbar icon on the site → **Enable Proofly on this site**.
2. Chrome prompts for permission if needed. You can also grant access to
   synced sites together or choose **Allow access to all sites** in the popup.
   Even with that permission, Proofly runs only on sites you enable.
3. Type into a `<textarea>`, text `<input>`, or simple `contenteditable`
   textbox and pause (~1 s): errors get wavy underlines. Click an underlined
   word → a fix popup offers a replacement, or an advice popup shows the
   category and explanation. Applying a fix writes it back (works with
   React-style controlled inputs and Slack-style Quill textboxes).

Open **Settings → Sites** to search enabled sites, set a proofreading level
or remove a site from all synced browsers. **Activate** requests permission
on this browser for a synced site. **Permission only** means Chrome still
grants access here but Proofly is off for that site. You can revoke that
grant or the separate all-sites grant here.

Useful to know:

- **Same privacy story** — field text is linted by the extension's packaged
  Harper worker on-device. Nothing leaves the machine; a runtime failure
  degrades silently and never blocks typing or throws into the page.
- **The toolbar icon shows per-tab state**: full colour where Proofly is
  enabled, grayscale + `OFF` badge where it isn't.
- **The enabled list syncs; grants don't.** Sites you enable follow your
  signed-in Chrome via `chrome.storage.sync`, but Chrome never syncs the
  permission grants themselves — on another device the menu reads "enabled on
  another device — click to activate here" until you click once.
- Only the **focused field in the visible, focused tab** is ever proofread,
  with a single in-flight request — background tabs cost nothing.
- Alongside plain fields and `contenteditable`, Proofly has adapters for
  ProseMirror, Quill, CKEditor 4 and 5, TinyMCE, Lexical, Slate, Draft.js,
  Trix and CodeMirror 5 and 6 in prose mode. Support varies by site and
  editor configuration. Google Docs and cross-origin frames remain best effort.

## Developer mode

Choose **Proofreading level → Developer mode** in Proofly’s toolbar menu
for an enabled website. For notes, turn on **Options → Developer mode for
notes** in the editor. The notes preference applies to all notes in this
browser. Both controls are off by default.

Proofly checks prose, including Markdown link labels and image alt text,
while skipping link destinations, inline backtick code, fenced code blocks,
URLs, email addresses, file paths, identifiers such as `getUserName` and
`user_name`, and environment variables such as `$HOME`. It also recognises
common terminal commands on their own lines.

For example, in ``See [wierd](docs/wierd.md) and run `npm test`.`` only
the visible word **wierd** is corrected. Apply all keeps the destination and
command intact. Use backticks for unusual commands or ambiguous filenames.
An unfinished code fence protects everything through the end of the text.

This setting applies to proofreading. **Rewrite** still processes the entire
note, so use rewrite preview to check code before accepting a rewrite.

## Custom dictionary

Harper accepts imported words, and Proofly also keeps its established
**post-filter** invariant: it retains the raw
correction list and renders only the corrections that survive it (squiggles,
cards, the summary count, and Apply all). Adding or removing a word re-derives
that filtered view instantly from the kept raw result — it never re-runs
Harper. **Apply all** always splices the selected surviving corrections into
the original snapshot; it never trusts an engine-produced whole-text result.

Matching rules:

- **Spelling-only.** Typed grammar/punctuation/capitalization corrections are
  never suppressed — adding "its" silences spelling complaints about *its*,
  not the grammar fix to *it's*. (On builds that omit `types`, the filter
  degrades to word-level matching, and the button is offered the same way.)
- **Single words only**, up to 64 characters; edge punctuation the model drags
  into a span (quotes, a trailing comma) is ignored when matching.
- **Case, hunspell-style:** an all-lowercase entry (`acme`) matches any
  capitalization (so it still works at sentence start); an entry with capitals
  (`Acme`) matches exactly.

Storage & sync: saved words use Chrome sync by default, with no Proofly account
or GitHub setup. Proofly keeps browser-specific, sharded change records rather
than repeatedly replacing one shared array. Concurrent additions on different
browsers therefore merge, removals are explicit, and a concurrent add/remove
keeps the word rather than losing it silently. Existing `customDictionary`
arrays remain as a read-only migration base, so upgrading does not discard
words. The options-page switch can instead keep the dictionary in
`chrome.storage.local` for that browser profile; turning sync back on merges
those local words with the synced list.

Chrome still applies its extension-sync quotas (about 100 KB total, 8 KB per
item, and 512 items). Proofly shards records across items and surfaces a quota
failure loudly; it never truncates a dictionary.

The options page can export the sorted dictionary as
`proofly-dictionary.txt`, with one word per line. Importing the same simple
format adds valid new entries to the current dictionary; it ignores blank
lines and skips duplicates or invalid multi-word entries without replacing
anything already stored.

## Harper Weirpacks

Proofly Settings can import Harper `.weirpack` archives containing custom
dictionaries and rules. Proofly asks the packaged Harper runtime to run the
pack's embedded tests before saving it, and a rejected pack is never enabled.
Imported packs are applied to both the notes editor and opted-in website
fields.

By default, each pack is stored as its own `chrome.storage.sync` item with a
small synced index. The per-pack file limit in this mode is 5,600 bytes,
leaving room for base64 encoding under Chrome's 8 KB per-item quota.

After GitHub sync is connected, Settings also offers **Sync Weirpacks with
GitHub**. In that mode the working copy lives in `chrome.storage.local` and
Proofly syncs exact binary archives through the selected repository:

```text
weirpacks/index.json
weirpacks/<content-id>.weirpack
```

GitHub mode supports packs up to 25 MiB. Enabling it uploads existing
Chrome-synced packs before removing their old sync items. The remote index
records removals for 30 days so another computer cannot resurrect a deleted
pack. Switching back to Chrome sync is blocked while any installed pack is
larger than Chrome's limit. In both modes pack data stays behind the
trusted-extension storage boundary and is not exposed to website content
scripts.

## Sync between computers (optional)

GitHub sync is off by default. When enabled, Proofly stores each note as JSON
in the GitHub repository you choose. Use a **private repository** for personal
notes. Weirpack sync can then be enabled separately.

```text
index.json
notes/<note-id>.json
```

Setup:

1. Open Proofly Settings and click **Create repo**, or create a private repo
   manually. The prefilled link uses:
   `https://github.com/new?name=proofly-notes&description=Proofly+notes+sync&visibility=private`
2. Click **Create token**. Choose an expiry date. The link fills in the name,
   description and `contents:write` permission.
3. On GitHub, choose **Only select repositories**, select your notes repo, then
   generate and copy the token.
4. In **Settings → Sync & backup**, choose whether to sync credentials across
   devices, then paste your token. A single private repo
   connects and syncs automatically. If several repos appear, choose one.

**Public repositories** expose all synced notes and any synced Weirpacks to
anyone. Deleted files may remain in Git history. Proofly checks visibility
before sync and recovery. If a repo becomes public, sync pauses the next time
Proofly checks it. Making the repo public can expose previous uploads immediately.

To deliberately publish to a public repo, review the warning, type the displayed
`owner/repo` and click **Enable public sync on this device**. For an existing
connection, click **Sync now** to see the warning. Approval applies only to
that repository and branch in this Chrome profile. Repeat on each device.
**Turn off public sync** revokes approval here and leaves existing files on
GitHub. Disconnecting also clears local approval.

**Credential storage** is separate from notes sync. New connections keep the
token and repository in this Chrome profile by default. To sync notes on
another device, connect it to the same repository using its own token.

The local library stays the same when you change repositories. Each repository
and branch has its own sync history, including file revisions and pending
deletions. On upgrade, Proofly reuses older notes sync history only if the
remote index matches. A malformed Weirpack index stops pack sync so you can
restore a valid `weirpacks/index.json` from GitHub history before retrying.

Turn on **Sync GitHub credentials across devices** to share the connection
using Chrome sync. Existing synced connections keep this setting on. Turning
it off moves the credentials to this profile and removes the shared copy.
Browsers relying on that copy will need to reconnect. Disconnecting clears
the active credentials and keeps local notes.

Proofly stores tokens in plaintext in either storage area, restricted to
trusted extension contexts. Anyone with access to the Chrome profile may
still be able to read the token. Use an expiring fine-grained token scoped
to the notes repository with **Contents: read/write**.

Privacy: notes leave the device only if you enable this feature, and then they
go only to the GitHub repository and account you configured. Proofly has no
sync server. Proofreading and rewriting still run on-device.

## Notes & caveats

- Harper is deterministic spelling, grammar, punctuation, and style tooling,
  not a contextual AI proofreader. Known misses include
  `I seen two loafs yesterday`; the reviewed corpus records these boundaries.
- Proofly disables Harper's `LongSentences` rule. Its whole-sentence,
  advice-only diagnostic can hide useful spelling and grammar
  fixes under the engine's normal overlap removal. Other advice rules follow
  your rule settings and appear as non-applicable writing suggestions.
- Chrome's optional Rewriter API is experimental and flag names/availability
  can change between Chrome releases. It is invoked only by an explicit
  Rewrite action, never while typing.
- **Proofly is English-only for now.** Harper is English-focused,
  the in-page feature skips fields that declare a non-English `lang`, and all
  UI copy (including relative-time formatting) is hardcoded English. Other
  UI copy and diagnostics are English-only.

## References

- [Harper](https://github.com/Automattic/harper)
- [Chrome Rewriter API](https://developer.chrome.com/docs/ai/rewriter-api)
- [Built-in AI APIs overview](https://developer.chrome.com/docs/ai/built-in-apis)

## Privacy

See [PRIVACY.md](PRIVACY.md) for the privacy policy text used for Chrome Web
Store review. It covers local proofreading, per-site opt-in page access,
Chrome storage use, and optional GitHub notes sync.

## License

[MIT](LICENSE)
