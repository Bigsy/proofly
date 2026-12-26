# Chrome Web Store assets

Final uploads (exact store dimensions, 24-bit PNG, no alpha):

| File | Store slot | Size |
| --- | --- | --- |
| `icon-128.png` | Store icon (alpha allowed here) | 128×128 |
| `small-promo-440x280.png` | Small promo tile | 440×280 |
| `marquee-1400x560.png` | Marquee promo tile | 1400×560 |
| `screenshot-1-editor-1280x800.png` | Screenshot 1 — editor + live underlines | 1280×800 |
| `screenshot-2-corrections-1280x800.png` | Screenshot 2 — corrections list | 1280×800 |
| `screenshot-3-library-1280x800.png` | Screenshot 3 — notes library | 1280×800 |
| `screenshot-4-website-1280x800.png` | Screenshot 4 — in-page spell check on a normal website | 1280×800 |

The extension icons in `../icons/` (16/48/128) are rendered from the same
source.

## Store privacy copy

Proofly should be described as offline and on-device: packaged Harper
WebAssembly performs proofreading, while Chrome AI is used only for an explicit
optional rewrite. Explain that notes stay local unless the user enables GitHub
sync with a fine-grained token. Notes and any separately enabled Weirpacks
sync to the selected repository. A public repository requires explicit approval
in each Chrome profile. Proofly has no sync server.

Use `PRIVACY.md` as the public privacy policy, and `store/SUBMISSION.md` for
the Chrome Web Store privacy-field and reviewer-copy prompts.

## Packaging

Use `npm run pack:dev` while testing local changes. Each run creates a
separate ZIP under `dist/dev/`. Chrome displays **Proofly (Development)**
and a development version label. The source manifest stays unchanged.

For a Chrome Web Store upload, finish the extension changes, set the new
version in `manifest.json`, `package.json` and `package-lock.json`, then commit
them together. Run `npm run pack:store` in a full Git checkout. Upload only
the printed `dist/store/proofly-v<version>.zip` file.

The first commit introducing a version on the branch defines its upload
contents. The ZIP comment records that commit. Repeating an identical build
returns the existing path. Changed extension files require a new version,
even in a fresh checkout. Older timestamped uploads for the same version
also block a new store build. Keep those archives for reference.

Both commands check the pinned Harper files and include only the extension
paths listed in `tools/package-store.sh`. The release workflow checks and
packages the version commit before pushing the commit and tag together.

## Sources / rebuilding

- `src/icon.svg` — master icon (used for 48 and 128).
- `src/icon-small.svg` — simplified variant with heavier strokes for 16/32 px.
- `src/demo-site.html` — the generic recipe-blog page (comment box) used for
  the screenshot-4 in-page capture.
- `src/build.py` — composes the tiles + screenshots: embeds the real UI
  captures from `work/ui-*.png` (base64) into SVG layouts, renders with
  `rsvg-convert`, flattens to 24-bit PNG with ImageMagick.

```sh
# icons
rsvg-convert -w 128 -h 128 src/icon.svg -o ../icons/icon128.png
rsvg-convert -w 48  -h 48  src/icon.svg -o ../icons/icon48.png
rsvg-convert -w 16  -h 16  src/icon-small.svg -o ../icons/icon16.png

# tiles + screenshots (needs work/icon256.png + work/ui-*.png)
rsvg-convert -w 256 -h 256 src/icon.svg -o work/icon256.png
python3 src/build.py
```

## Re-capturing the UI shots

The `work/ui-*.png` captures are real screenshots of the side panel taken in
the `proofly-chrome` MCP Chrome at a 420×760 viewport with
`deviceScaleFactor: 2` (so the PNGs are 840×1520). The flow: install the
extension, open `chrome-extension://<id>/sidepanel.html` in a tab, seed
`chrome.storage.local` with demo notes, type demo text with deliberate errors
into the editor, wait for "corrections suggested", screenshot.

`work/ui-website.png` (screenshot 4) is a real capture of the in-page feature
running on `src/demo-site.html`. Serve the page over HTTP
(`python3 -m http.server` — `file:` origins can't be enabled), install the
extension, enable Proofly for `http://localhost/*`, then at a 640×900 viewport
with `deviceScaleFactor: 2` (PNG is 1280×1800): type the typo'd comment into
the textarea, wait for the squiggles, click a squiggled word so the fix popup
is open, screenshot. Two gotchas: the page CSS sets
`::spelling-error { text-decoration-line: none; }` so Chrome's native
spellcheck dots don't double-underline Proofly's squiggles (don't use
`spellcheck="false"` — Proofly deliberately skips such fields), and the fix
popup opens at the click coordinates, so click a word whose popup won't cover
the other squiggles or the page's submit button.
