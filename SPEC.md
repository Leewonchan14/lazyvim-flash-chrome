# SPEC — LazyVim Flash in Chrome (MV3 extension)

Build a Chrome extension that puts a **LazyVim-like normal-mode caret** on every page, with Vim
motions, visual mode, and **flash.nvim-style hint jumping**: press `s`, type one or more characters,
hint labels appear on every visible occurrence, press a label to jump.

Hermes owns the acceptance test (`tests/e2e.mjs`, Playwright) and will run it in real Chromium with
the unpacked extension. Your job is the extension itself and a Korean README. Do not write
`tests/e2e.mjs`.

## Hard constraints

- Manifest V3, **vanilla JS/CSS/HTML, no build step, no external libraries, no remote code**.
- Must load unpacked via `--load-extension=<dir>` in Chromium 145 without manifest warnings.
- Content script at `document_idle` on `http://*/*`, `https://*/*`, `file:///*`, top frame only.
- **Shadow DOM isolation**: one host element `<lazyvim-flash-host id="lazyvim-flash-host">` added to
  `<html>`; all UI inside `attachShadow({mode:'open'})`. Fixed positioning, `z-index: 2147483647`,
  `pointer-events: none` for the overlay. Never restyle or rewrite page DOM/text — the only page
  mutation is adding/removing that host element and updating its `data-*` attributes.
- Listen on `window` in the **capture phase**. Call `preventDefault()` + `stopPropagation()` only for
  keys you actually handle. Never swallow keys when `enabled=false`, when focus is in an editable
  element, or when Alt/Meta is held.
- Idempotent: double injection must not create a second cursor or duplicate listeners
  (`if (window.__vimflashBooted) return;` plus a host-exists check).
- Every `.js` must pass `node --check`; `manifest.json` must parse with `python3 -m json.tool`.

## Files

```
manifest.json
src/content.js        entry: boot, mode state, key router, enable/disable, debug state writer
src/indexer.js        visible-text character/line index
src/cursor.js         cursor geometry + motions + click placement
src/render.js         shadow DOM UI (cursor block, visual rects, flash hints, query pill, toast)
src/flash.js          flash mode: matching, labels, key handling
src/visual.js         visual mode: anchor, selection rects, copy
popup/popup.html|css|js   global on/off toggle (chrome.storage.sync key "enabled", default true)
README.md             Korean: install, keymap, limitations
```

Manifest `content_scripts.js` lists files in dependency order; they share one isolated-world global
scope. Keep it under ~6 files; a single large `content.js` is acceptable if cleaner, but `README.md`
and `popup/` are required.

## Modes

`normal` (default) · `visual` · `flash`. UI feedback is the cursor style plus overlays. `Escape`
always returns to `normal`; entering `normal` clears visual/flash overlays.

### Text index

- TreeWalker over `document.body` text nodes. Skip: `SCRIPT`, `STYLE`, `NOSCRIPT`, `TEXTAREA`,
  `INPUT`, `SELECT`, `OPTION`, `TEMPLATE`, our host subtree, and invisible elements
  (`el.checkVisibility?.({checkOpacity:true, checkVisibilityCSS:true}) === false` or zero-size rect).
- Only text intersecting the viewport plus a 25% margin (keeps it fast); cap 20,000 characters.
- Character positions from `Range` rects (one grapheme per Range where cheap; `getBoundingClientRect`
  per char). Guard against detached nodes and mid-index mutations with try/catch.
- **Lines**: chars whose rect vertical centers are within 4px and whose horizontal gap to the
  previous char is ≤ `max(24, 2 * lineHeight)` form one visual line. This must keep a fixed sidebar
  and the article as separate lines (large gap) while merging inline links into the article line.
  Lines sorted top→bottom, then left→right; chars sorted left→right. Also give each char an
  `absIndex` in document order (lines in the above order) for range/selection logic.
- Rebuild (debounced 120ms + rAF) on `scroll` (window and capture), `resize`, and `MutationObserver`
  (childList/characterData) — but never rebuild because of our own host updates.
- When the DOM/font settles, positions must be accurate enough that `cursor.rect` sits on the glyph
  (E2E tolerance ±8px).

### Normal-mode cursor

- A block cursor is **always present** on every page after load, even before any key is pressed.
  Initial position: first line in the viewport, first character of its leftmost run when reading
  order; fallback to viewport center if no text.
- Style: filled orange block `rgba(255,157,0,.55)`, 1px solid `rgba(255,157,0,.95)`, radius 2px,
  width ≈ character advance (min 6px), height ≈ line height (min 14px).
- It must stay glued to its text character while scrolling (fixed overlay recomputed each rAF) and
  be clamped back into the viewport (nearest char) if that character scrolls fully out of view.
- Click (non-editable target): move cursor to the character nearest the click point within 120px;
  otherwise nearest character on screen. No `preventDefault` on clicks.
- While `document.activeElement` is editable (`input`, `textarea`, `select`, `[contenteditable]`,
  `designMode=on`), render the cursor at 35% opacity and do **not** intercept keyboard input.

### Normal-mode keys

Handled only when enabled, not editable, no `defaultPrevented`, no Alt/Meta. Map by `event.code`
(`KeyH`, `KeyJ`, `KeyK`, `KeyL`, `KeyW`, `KeyB`, `KeyM`, `KeyV`, `KeyS`, digits) so a Korean IME
layout still behaves like Vim; for `event.key`-only events fall back to lower-cased key.

| Key | Action |
|---|---|
| h / l | previous / next character. At line start, `h` goes to end of previous line; at line end, `l` goes to start of next line. |
| j / k | next / previous visual line, preserving the desired x (px) while moving vertically. |
| w / b | next / previous **word start**. Word char = letter/digit/`_`/any non-ASCII letter (한글 etc.); punctuation separates. |
| 0 / $ | first / last character of the current line. |
| M | character nearest the **viewport center**. |
| Ctrl+d / Ctrl+u | Scroll window by `±innerHeight/2` (`behavior:'instant'`), then snap the cursor to the character nearest its previous viewport point (within 200px; else clamp on screen). After the scroll the cursor must appear to stay at the same screen position. |
| v | enter visual mode. |
| s | enter flash mode. |
| Escape | back to normal (no-op in normal). |
| anything else | not handled — let the page see it. |

Movement keys scroll the window minimally when the new cursor position would be off-screen, then
re-index.

### Visual mode

- `v` sets the anchor at the cursor and enters `visual`; the cursor block turns blue
  (`rgba(64,120,255,.75)`).
- All normal motion keys (`hjkl`, `wb`, `0$`, `M`, Ctrl+d/u) move the cursor and extend the
  selection. Selection is [anchor, cursor] in `absIndex` order (inclusive).
- Render the selection as one rect per intersected visual line: from the min to max x of the
  selected chars on that line, height = line height; fill `rgba(64,120,255,.35)`.
- `y` copies the selected text (line texts joined with `\n`, no trailing newline) with
  `navigator.clipboard.writeText`, falls back to a temporary off-screen textarea + `execCommand`.
  Then return to normal and show a small "Copied N chars" toast for ~1.2s.
- `v` again or `Escape` exits to normal (cursor stays at its current char). `s` is ignored in visual.

### Flash mode

- `s` from normal enters flash; the anchor is the current cursor. A bottom-center pill shows
  `s: <query>` (monospace, dark translucent, orange border) and `N matches`.
- **Matches**: every occurrence of `query` inside a single text node, within the visible viewport
  (+5% margin), left-to-right, non-overlapping. Case-insensitive when the query has no uppercase
  character; case-sensitive as soon as it does. Empty query → 0 matches.
- **Hints**: up to 26 matches **nearest to the flash anchor** (distance between match start and
  cursor) get one label each, from `asdfghjklqwertyuiopzxcvbnm`. Badge: 16×16px rounded rect,
  background `#ff9d00`, dark bold monospace 11px text, placed just above-left of the match start,
  clamped into the viewport. The match itself gets a subtle orange underline/highlight so the user
  sees what will be jumped to. If more than 26 matches, show hints on the nearest 26 (report the
  real total in `matchCount`).
- **Keys** (flash mode owns every keydown while active):
  - printable single character (no Ctrl/Alt/Meta): if it is a displayed label **and** `query + key`
    has no matches → jump to that match. Otherwise append to query (cap 40 chars).
  - `Backspace`: remove last character; if query becomes empty, stay in flash with 0 matches.
  - `Enter`: jump to the nearest match if any.
  - `Escape`: exit to normal.
  - `s` is just a printable char here (not a mode toggle).
- Jump = cursor to the match's first character, mode `normal`, clear flash UI, ensure visible.
- The typed query itself must never be inserted into the page or an input.

### Enable / popup

- `chrome.storage.sync.get({enabled:true})` at boot; `chrome.storage.onChanged` toggles live:
  `enabled=false` removes/hides all UI and stops key interception.
- Popup: compact card (≈240px): title "LazyVim Flash", on/off switch bound to storage, keymap cheat
  sheet, version. Plain HTML/CSS/JS, works in light and dark (`prefers-color-scheme`).
- Guard all `chrome.*` calls with try/catch or optional chaining so the content script still runs
  when injected manually in a plain page (used for smoke tests).

## Debug state (required — the E2E test reads this)

Because content scripts live in an isolated world, publish state **on the host element**, never via
a page global:

`<lazyvim-flash-host id="lazyvim-flash-host" data-vimflash-state="<JSON>"
   data-vimflash-mode="normal|visual|flash" data-vimflash-enabled="true|false">`

`data-vimflash-state` must be updated **synchronously inside the keydown handler** and after every
index rebuild, and be valid JSON:

```jsonc
{
  "version": "0.1.0",
  "enabled": true,
  "mode": "normal",                       // normal | visual | flash
  "lastAction": "init",                   // short tag, e.g. move|scroll|flash-enter|flash-type|flash-jump|visual-enter|visual-copy|toggle|click
  "index": { "lines": 42, "chars": 1200, "viewportOnly": true },
  "cursor": {
    "rect": { "x": 100, "y": 20, "width": 9.6, "height": 26 },  // viewport px
    "char": "a", "lineIndex": 0, "charIndex": 0, "absIndex": 0,
    "text": "alpha beta gamma"            // full text of the current line
  },
  "flash": null | {
    "query": "fla", "matchCount": 3,
    "hints": [ { "label": "a", "text": "fla",
                 "targetRect": { "x": 110, "y": 180, "width": 20, "height": 18 }, // match start glyph
                 "labelRect": { "x": 92, "y": 162, "width": 16, "height": 16 } } ]
  },
  "visual": null | { "anchorAbs": 5, "span": 4, "selectedText": "vimm" }
}
```

Notes:
- `cursor.rect` is in viewport coordinates (same space as `getBoundingClientRect`).
- `char` = the single character at the cursor; `text` = the line's text.
- `flash.matchCount` = total visible matches (not capped at 26); `hints` ≤ 26, nearest first.
- `visual.span` = number of selected characters (absIndex inclusive range length).
- `visual.selectedText` = exactly what `y` would copy, `\n`-joined lines.
- Keep the JSON compact (< 8KB) and update it at most ~30×/s.

Also expose `window.postMessage` bridge for manual debugging (page → `{type:'vimflash:get-state',
id}`; content replies `{type:'vimflash:state', id, state}`). Implement it if cheap, but the
`data-vimflash-state` attribute is the contract the E2E test uses.

## Non-goals (v1 — document in README)

- Insert mode, `:` commands, search `/`, counts (`3j`), text objects, undo.
- Iframes and closed shadow roots of other elements (top frame only).
- IME/Korean composition in the flash query (ASCII typing; Korean page text still matches when the
  ASCII query does not need IME — matching itself is Unicode-safe).
- Persisting the cursor across navigation, inner scroll containers (window scroll only).
- Sites that already capture all keys (e.g. Google Docs/Figma) may conflict; toggle off via popup.

## Acceptance criteria (Hermes runs these; you self-check the subset marked [self])

1. [self] `for f in src/*.js popup/*.js; do node --check "$f"; done` · `python3 -m json.tool manifest.json`.
2. [self] Load `tests/fixture.html` over `http://127.0.0.1:<port>` in a normal browser tab with the
   scripts injected manually (append them in manifest order). After 500ms:
   `document.getElementById('lazyvim-flash-host')` exists and its `data-vimflash-state` parses with
   `mode === "normal"` and `cursor.rect.width > 0`.
3. [self] Dispatch `new KeyboardEvent('keydown', {key:'l', code:'KeyL', bubbles:true, cancelable:true})`
   on `window` → `data-vimflash-state.cursor.charIndex` increases by 1.
4. E2E in Chromium 145 with `--load-extension` (Hermes): cursor on load; `hjkl`; `w`/`b`; `M`;
   Ctrl+d/u scroll + screen-anchored cursor; `v` + `l`×4 + `y` (clipboard equals `selectedText`);
   `s` + type `fla` (multiple multi-char matches, ≥3 hints) + label jump; `s` + type `final` + label
   jump; Escape cancels flash; typing into `<input>` is not intercepted; page `innerText` unchanged.
5. No page-global pollution, no page text mutation, no layout shift caused by the host (position
   fixed, width/height 0 wrapper around the fixed overlay layer).

## Deliver report

When done, report: files created, any deviation from this spec with the reason, and the exact
commands you ran for [self] checks with their output. Do not claim Chrome E2E — Hermes runs it.
