# SPEC v2 — LazyVim-grade motions, visual flash, Korean IME flash

Extends the working extension (`SPEC.md`, current code, 14/14 E2E). Keep every existing behavior,
the debug-state contract, and the shadow-DOM/isolated-world rules. This round adds the missing
LazyVim/Vim navigation surface, flash inside visual mode, and Korean IME input in flash mode.

Hermes owns `tests/e2e.mjs` and `tests/fixture.html` (already updated with new test blocks). Do not
edit them, `SPEC.md`, or `SPEC2.md`. Do not claim Chrome E2E.

## 0. Scope

Implement all **navigation / selection / search** keys below. Editing operators (`d`, `c`, `x`, `p`,
`dd`, `ciw`, `gcc`, …), insert mode, macros, undo and Ex commands are **out of scope** — a browser
page is read-only. `README.md` must say that.

## 1. Modes and parser

Modes: `normal` · `visual` (charwise) · `visual-line` · `flash`.

Add a small Vim-style pending parser to `src/content.js`:

- **Count**: digits `1`–`9` start a count; following digits append; `0` appends only when a count is
  already active, otherwise `0` is the line-start motion. Max 999. Show the raw buffer in
  `state.pending` (e.g. `"3"`).
- **Prefixes**: `g`, `z`, `f`, `F`, `t`, `T`, `m`, `'`, `` ` `` set `state.pending` to that key and
  consume the next key. Unknown/invalid follow-ups clear the pending state without acting.
- `Escape` clears count/pending and returns to normal (or exits flash first). Existing behavior kept.
- Counts apply by repeating the motion N times (h/j/k/l/w/e/b/ge/} /{) or by choosing the N-th
  occurrence (f/F/t/T, `*`/`#` repeat). `{n}G` and `{n}gg` mean indexed line `n` (1-based).
- **Case matters**: uppercase motions (`E W B F T N G H M L V Y`) are Shift+letter. Derive the
  action from `event.code` (`KeyE` → `e`/`E` using `shiftKey`) so a Korean IME layout still works,
  and use `event.key` for printable arguments (counts are digits, `$`, marks, char-find). Never
  lowercase the action unconditionally — the current `keyAction()` does and must be replaced.
- All keys must still be ignored when the active element is an editable element that is **not** the
  flash input (see §5).

## 2. Motion semantics

Word classes (Unicode-safe):
- **word** = `/\p{L}|\p{N}|_/u`; **punct** = non-whitespace, non-word; **space** = whitespace.
- `w`/`b`/`e`/`ge` operate on runs of word chars *and* runs of punct chars (Vim behavior:
  `foo-bar` has two words, `-` is a word).
- `W`/`B`/`E`/`gE` use whitespace-only runs (WORD).

Implement in `src/indexer.js`/`src/content.js` (keep existing line/column model):

| Key | Motion |
|---|---|
| `w` / `W` | next word start / next WORD start; skip current run, skip whitespace, land on first char of the next run |
| `b` / `B` | previous word start / previous WORD start |
| `e` / `E` | end of current-or-next word / WORD (if cursor already at a run end, move to the next run's end) |
| `ge` / `gE` | previous word end / WORD end |
| `0` | first char of the line |
| `^` | first non-space char of the line |
| `$` | last char of the line (including trailing spaces) |
| `g_` | last non-space char of the line |
| `gg` / `G` | first / last indexed line; `{n}gg`/`{n}G` → line n (1-based, clamped) |
| `H` / `M` / `L` | top / middle / bottom visible line, then char nearest `desiredX`. H/L choose only lines fully inside the viewport (fallback: partially visible) |
| `Ctrl+d` / `Ctrl+u` | existing half-page scroll (count = N halves) |
| `Ctrl+f` / `Ctrl+b` | full-page scroll: `innerHeight - 2*lineHeight`, re-anchor cursor at the same screen point |
| `Ctrl+e` / `Ctrl+y` | scroll one line (`line.height`) down/up; keep the cursor's character if it stays on screen (count = N lines) |
| `zz` / `zt` / `zb` | scroll so the cursor line is centered / at the top / at the bottom of the viewport |
| `f{c}` / `F{c}` / `t{c}` / `T{c}` | find char within the **current line**; `t/T` stop one char before; count = Nth occurrence; store the last char-find |
| `;` / `,` | repeat last char-find same / opposite direction |
| `%` | bracket match for `()[]{}` over the whole index. If not on a bracket, use the first bracket later on the current line. Nesting-aware; forward and backward |
| `{` / `}` | previous / next **block**: lines carry a `blockKey` (nearest ancestor whose computed display is block/flex/grid/list-item/table, not inline). `}` = first line below whose blockKey differs, jump to its first char; `{` = first line of the previous block |
| `(` / `)` | previous / next sentence: boundary = `[.!?]` followed by whitespace (or line end); land on the first non-space char of the next/previous sentence |
| `*` / `#` | search the word under the cursor (whole word, case-sensitive) forward/backward, jump to its start; set `lastSearch` |
| `n` / `N` | repeat `lastSearch` forward/backward (flash jumps also set `lastSearch` to the literal query); wrap inside the index |
| `m{a-z}` | set mark (store node+offset key and absIndex). `'{a-z}` jump to the mark's line start, `` `{a-z} `` jump to the exact char. Missing mark = no-op |
| `Ctrl+o` / `Ctrl+i` | jump-list back / forward. Push the current position before: flash jump, `gg`/`G`, `H`/`M`/`L`, `f/F/t/T`, `%`, `{`/`}`, `(`/`)`, `*`/`#`, `n`/`N`, mark jumps, `/`. Cap 50. Ctrl+o pops back (pushing onto forward), Ctrl+i reverses |

`j`/`k` keep the existing column-aware scoring and desired-x preservation. Counts repeat them.

## 3. Visual modes

- `v`: enter `visual` (charwise); press again to leave. `V`: enter `visual-line`; press again to leave.
- All motions in §2 move the cursor and extend the selection. `desiredX` logic applies.
- `o`: swap anchor and cursor (selection unchanged).
- Selection:
  - charwise: `[min(anchor,cursor), max]` by absIndex inclusive; rects per line; `selectedText` =
    line slices joined `\n`.
  - linewise: all chars of every line between the anchor line and cursor line; full line rects;
    `selectedText` = full line texts joined `\n` (no trailing newline).
- `y` copies `selectedText` and returns to normal (existing). `Y` copies as **linewise** (full lines
  spanned by the selection, or the current line in normal mode) and returns to normal.
- `Escape` → normal. Movement keys keep working. `s` enters flash keeping the visual mode as origin.

## 4. Flash in visual mode

- `s` works in `normal`, `visual`, `visual-line`, and `/` is an alias for `s` in normal mode.
- `flash.returnMode` = the mode at entry. `Escape` / Backspace-to-empty / cancelling restores that
  mode. A **jump** sets the cursor to the match and restores that mode:
  - from normal → normal, as today;
  - from visual/visual-line → back to that visual mode **with the anchor unchanged**, so the
    selection extends from the old anchor to the jumped match. Do not clear `visualAnchor`.
- Flash anchor for label ordering = cursor at entry (in visual mode: the cursor, not the anchor).
- After a jump, set `lastSearch = {text: query, kind: 'literal'}` so `n`/`N` continue.
- Everything else (match rules, 26 nearest labels, label/Enter/Escape/Backspace behavior, match
  count) stays as in `SPEC.md`.

## 5. Korean / IME in flash (key requirement)

Typing Hangul must filter matches exactly like Latin.

- Add a single hidden `<input type="text">` inside the shadow root (offscreen: `position:fixed;
  left:-10000px; top:0; width:1px; height:1px; opacity:0;`), reused across sessions.
- On entering flash: clear it, `input.focus({preventScroll:true})`, show the caret-less pill, and
  read the query from `input.value` on every `input` event (including composition updates). This
  gives IME composition for free.
- `state.flash.query` must contain the live composed text (e.g. `플`, `플래`, `플래시`); `matchCount`
  and `hints` refresh on each `input` event. Do not require Enter/compositionend to update.
- Keydown handling while flash:
  - `Escape` → exit flash; `Enter` → jump nearest (preventDefault both).
  - If `!event.isComposing`, the key is a single printable char, no Ctrl/Alt/Meta, and it is a
    visible label **and** `query + key` has no matches → jump (preventDefault).
  - Every other printable key, Backspace, arrows, etc. must reach the hidden input. Do **not**
    `preventDefault` them in the window capture handler; an `input`-element bubble listener may
    `stopPropagation()` so page-level shortcut listeners do not react.
- `isEditable()` must treat our hidden input as NOT editable (otherwise flash dies). Use
  `host.shadowRoot.activeElement === flashInput` (document.activeElement is the host).
- On exit/jump: blur the input, clear its value. If the input loses focus while flash is active,
  exit flash back to `returnMode` (use a `setTimeout(0)` guard so the jump path is not cancelled).
- Matching must stay Unicode-safe: case-fold only for Latin (Hangul unchanged); `Array.from` for
  the 40-char query cap. Matches of Hangul text (precomposed syllables) must work.
- Add a Korean test paragraph in the fixture (`#p-ko`) — do not modify the fixture, it already
  contains one.

## 6. Debug state additions (Hermes E2E reads these)

Keep the existing shape and fields; add:

```jsonc
"mode": "normal | visual | visual-line | flash",
"pending": "",                       // "3", "g", "f", "'", "z", "" ...
"visual": null | {
  "anchorAbs": 0, "span": 5, "linewise": false,
  "selectedText": "sideb",
  "selectedTextLength": 5, "selectedTextTruncated": false
},
"flash": null | {
  "query": "플래시", "matchCount": 2,
  "returnMode": "normal | visual | visual-line",
  "hints": [ { "label": "a", "text": "플래시", "targetRect": {…}, "labelRect": {…} } ]
},
"lastSearch": null | { "text": "flash", "kind": "word | literal" },
"marks": 2,                          // number of set marks
"jumpBack": 3, "jumpForward": 1
```

- `mode=visual-line` is a new value; `visual.linewise` must be true there.
- `flash.query` updates synchronously on `input` events (the E2E reads the attribute right after
  `insertText`).
- Keep the attribute < 8 KB (truncate selectedText at 2000 chars as today).

## 7. Keys that must NOT be stolen

- Editable focus (input/textarea/select/contenteditable) keeps native typing; only our hidden flash
  input is special-cased.
- Unhandled keys still pass through untouched. Browser-reserved combos are fine to preventDefault
  only when we act (Ctrl+d/u/f/b/e/y/o/i verified cancelable in Chromium 145).
- The existing popup toggle still disables everything.

## 8. Acceptance (Hermes runs; do not touch `tests/e2e.mjs`)

1. Existing 14 checks keep passing.
2. `node --check` every js, `manifest.json` parses.
3. New E2E cases in real Chromium (Hermes): `e/E`, `ge/gE`, `W/B`, `^/g_`, `gg/G`, `3j`/`3l`,
   `H/M/L`, `f/t/;/,,`, `%`, `{/}`, `(`, `*`+`n/N`, marks, `Ctrl+o/i`, `Ctrl+f/b`, `Ctrl+e/y`,
   `zz/zt/zb`, visual `V`+`o`+`y`, visual flash (`v` → `s` → query → label → selection extends),
   Korean flash (IME composition + insertText), and `n` after a flash jump.
4. Page `innerText` unchanged, no pageerrors, one host, overlay badges never leak (existing check).

## 9. Self-check for omp

- `for f in src/*.js popup/*.js; do node --check "$f"; done`
- Inject into `tests/fixture.html` in a browser (your WebKit eval or manual) and verify:
  - `e` on `foo-bar-baz` lands on the `o` of `foo`; `E` lands on the `z` of `baz`;
    `W` from `foo` lands on `q` of `qux`.
  - `^` on the `<pre>` line lands on `i`; `g_` lands on the last `s`.
  - flash input receives `keyboard.insertText('플래시')`-equivalent and state.query becomes it.
- Report files changed, deviations, and the exact commands you ran. Do not claim Chrome E2E.
