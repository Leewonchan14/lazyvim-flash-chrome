# VERIFY — indexer performance fix

Worktree root: `/home/ubuntu/projects/browser-flash-vim-wt/perf`

## Before / After performance (`tests/perf.mjs`)

### Before (current HEAD `f9cbb60`, v1.2.0, `src/indexer.js` unmodified)

Command:

```sh
cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs; code=$?; echo "EXIT:$code"
```

Raw output:

```json
{"longtaskCount":8,"longtaskMaxMs":327,"longtaskTotalMs":2387,"indexChars":5422,"indexLines":86,"searchMatchCount":47,"failures":["longtaskMaxMs > 120","longtaskTotalMs > 500"],"errors":[]}
EXIT:1
```

### After (`src/indexer.js` fixed per R1–R3)

Command:

```sh
cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs; code=$?; echo "A2 EXIT:$code"
```

Raw output:

```json
{"longtaskCount":0,"longtaskMaxMs":0,"longtaskTotalMs":0,"indexChars":5422,"indexLines":86,"searchMatchCount":40,"failures":[],"errors":[]}
A2 EXIT:0
```

Gate: `longtaskMaxMs <= 120` (0), `longtaskTotalMs <= 500` (0), `indexChars > 0` (5422), visible-text match count `>= 1` (40). Pass.
`indexChars` and `indexLines` are identical to before (5422/86). The old count 47 included clipped lines outside the scroll container that the old scan kept in `info.text`; the new index only keeps the visible section (40 visible matches), as required by R1.

## A1. Syntax check

Command:

```sh
for f in src/*.js; do node --check "$f" || exit 1; done; echo "A1 EXIT:$?"
```

Raw output (`node --check` produced no output for any file):

```text
A1 EXIT:0
```

Exit code: `0`.

## A3. Existing suites

### A3-1 `npm test` (53/53)

Command:

```sh
cd tests && PORT=8921 npm test; code=$?; echo "A3-test EXIT:$code"
```

Raw output:

```text
> test
> xvfb-run -a -s '-screen 0 1400x900x24' node e2e.mjs

      cursor char="s" line=0 rect={"x":14,"y":18,"width":7.828125,"height":15}
PASS  T1 cursor exists on page load (normal mode)
PASS  T2 h/l move by character, j/k by line
PASS  T2b j/k stay inside the current column
PASS  T2c j never lands on control characters
PASS  T3 w/b move to word starts
PASS  T4 0 and $ jump to line ends
      M -> center (795,352) char="m"
PASS  T5 M moves to viewport middle
      scroll 0 -> 360 -> 0, cursor y 342 -> 324
PASS  T6 Ctrl+d/Ctrl+u scroll half page, cursor keeps screen anchor
      copied "sideb" (5 chars)
PASS  T7 visual mode selects, y copies to clipboard
      query=fla matches=4 hints=adfg
PASS  T8 flash: multi-char query, hints, label jump
PASS  T8c flash reaches text inside display:contents wrappers
PASS  T38 flash labels: hand-friendly whitelist ordered by match distance
PASS  T8b Escape cancels flash, backspace edits query
PASS  T9 typing inside an input is not intercepted
PASS  T12 e/E/W/B/ge/gE word motions
PASS  T13 ^/g_/$ line edges
PASS  T14 gg/G, 3j/3l/5G counts
PASS  T15 H/M/L screen positions
PASS  T16 f/F/t/T/;/, char find
PASS  T17 % bracket match
PASS  T18 {/} paragraphs, (/) sentences
PASS  T19 */# word search + n/N
PASS  T20 marks m{a-z} and jumps
PASS  T21 Ctrl+o / Ctrl+i jump list
PASS  T22 Ctrl+f/b page scroll, Ctrl+e/y line scroll
PASS  T23 zz/zt/zb cursor screen placement
PASS  T24 V linewise selection, y copies lines, o swaps
PASS  T25 flash inside visual mode extends the selection
PASS  T26 Korean flash query (insertText + IME composition)
PASS  T27 n repeats the last flash query after a jump
PASS  T8c typing a full flash word never triggers a label jump
PASS  T28 IME sink stays focused outside flash and vim keys still work
PASS  T29 Enter clicks the element at the cursor
PASS  T30 gi/gI focus inputs
PASS  T31 jump-list panel shows entries and gJ toggles it
PASS  T32 arrows/Space/Home/End keep working with the sink focused
PASS  T33 flash hints anchor on the word start and cover it
PASS  T34 Ctrl+d/u scroll the container under the cursor
PASS  T35 Korean IME entry/toggle matrix
PASS  T36 flash works inside a focus-trapped modal
PASS  T10 popup toggle disables and re-enables the extension live
PASS  T11 page text untouched, no extra hosts, no errors
PASS  T37 global command/message toggle updates content, toast, and popup
PASS  T39 toolbar badge mirrors the enabled state
PASS  T40 Alt+F turns the extension on and enters flash; real inputs keep typing
PASS  T41 toggle toast is visible while the overlay is OFF
PASS  T42 persistent status badge stays visible ON and OFF
PASS  T43 pre-entry composition does not leak into flash query
PASS  T44 first jamo right after entry is kept
PASS  T45 pill tracks live IME composition
PASS  T46 g prefix menu
PASS  T47 z/char prefix menu
PASS  T48 every remaining two-step prefix shows a menu

---- summary ----
PASS  T1 cursor exists on page load (normal mode)
PASS  T2 h/l move by character, j/k by line
PASS  T2b j/k stay inside the current column
PASS  T2c j never lands on control characters
PASS  T3 w/b move to word starts
PASS  T4 0 and $ jump to line ends
PASS  T5 M moves to viewport middle
PASS  T6 Ctrl+d/Ctrl+u scroll half page, cursor keeps screen anchor
PASS  T7 visual mode selects, y copies to clipboard
PASS  T8 flash: multi-char query, hints, label jump
PASS  T8c flash reaches text inside display:contents wrappers
PASS  T38 flash labels: hand-friendly whitelist ordered by match distance
PASS  T8b Escape cancels flash, backspace edits query
PASS  T9 typing inside an input is not intercepted
PASS  T12 e/E/W/B/ge/gE word motions
PASS  T13 ^/g_/$ line edges
PASS  T14 gg/G, 3j/3l/5G counts
PASS  T15 H/M/L screen positions
PASS  T16 f/F/t/T/;/, char find
PASS  T17 % bracket match
PASS  T18 {/} paragraphs, (/) sentences
PASS  T19 */# word search + n/N
PASS  T20 marks m{a-z} and jumps
PASS  T21 Ctrl+o / Ctrl+i jump list
PASS  T22 Ctrl+f/b page scroll, Ctrl+e/y line scroll
PASS  T23 zz/zt/zb cursor screen placement
PASS  T24 V linewise selection, y copies lines, o swaps
PASS  T25 flash inside visual mode extends the selection
PASS  T26 Korean flash query (insertText + IME composition)
PASS  T27 n repeats the last flash query after a jump
PASS  T8c typing a full flash word never triggers a label jump
PASS  T28 IME sink stays focused outside flash and vim keys still work
PASS  T29 Enter clicks the element at the cursor
PASS  T30 gi/gI focus inputs
PASS  T31 jump-list panel shows entries and gJ toggles it
PASS  T32 arrows/Space/Home/End keep working with the sink focused
PASS  T33 flash hints anchor on the word start and cover it
PASS  T34 Ctrl+d/u scroll the container under the cursor
PASS  T35 Korean IME entry/toggle matrix
PASS  T36 flash works inside a focus-trapped modal
PASS  T10 popup toggle disables and re-enables the extension live
PASS  T11 page text untouched, no extra hosts, no errors
PASS  T37 global command/message toggle updates content, toast, and popup
PASS  T39 toolbar badge mirrors the enabled state
PASS  T40 Alt+F turns the extension on and enters flash; real inputs keep typing
PASS  T41 toggle toast is visible while the overlay is OFF
PASS  T42 persistent status badge stays visible ON and OFF
PASS  T43 pre-entry composition does not leak into flash query
PASS  T44 first jamo right after entry is kept
PASS  T45 pill tracks live IME composition
PASS  T46 g prefix menu
PASS  T47 z/char prefix menu
PASS  T48 every remaining two-step prefix shows a menu
53/53 passed
A3-test EXIT:0
```

Exit code: `0` — 53/53 passed, 0 failed, 0 skipped.

### A3-2 `npm run test:features` (15/15)

Command:

```sh
cd tests && PORT=8922 npm run test:features; code=$?; echo "A3-features EXIT:$code"
```

Raw output:

```text
> test:features
> xvfb-run -a -s '-screen 0 1400x900x24' node e2e-105.mjs

PASS  T105-1 offscreen query scrolls to the nearest match
PASS  T105-2 g f link hints click a link; Esc cancels
PASS  T105-3 g F opens a link hint in a new tab
PASS  T105-4 ? opens help, Esc closes, visual survives
PASS  T105-5 options page changes hint size live
PASS  T105-6 empty text fields show the hint in their placeholder
PASS  T105-7 menu hints after the 52-candidate cap
PASS  T105-KO-1 gksrmf types the full 두벌식 keys and jumps to 한글
PASS  T105-KO-2 g reserves r for the 초성 extension and gr matches both words
PASS  T105-KO-2b compat jamo ㅎㄱ maps through 초성 and matches both words
PASS  T105-KO-3 gr is two 초성 hits and grd narrows to 한국어
PASS  T105-KO-4 r reaches 값/글/국 and q reaches only 밥
PASS  T105-KO-5 a literal 한글 query keeps the exact Korean match
PASS  T105-KO-6 gksrmf scrolls offscreen to the Korean needle
PASS  no page errors

---- summary ----
PASS  T105-1 offscreen query scrolls to the nearest match
PASS  T105-2 g f link hints click a link; Esc cancels
PASS  T105-3 g F opens a link hint in a new tab
PASS  T105-4 ? opens help, Esc closes, visual survives
PASS  T105-5 options page changes hint size live
PASS  T105-6 empty text fields show the hint in their placeholder
PASS  T105-7 menu hints after the 52-candidate cap
PASS  T105-KO-1 gksrmf types the full 두벌식 keys and jumps to 한글
PASS  T105-KO-2 g reserves r for the 초성 extension and gr matches both words
PASS  T105-KO-2b compat jamo ㅎㄱ maps through 초성 and matches both words
PASS  T105-KO-3 gr is two 초성 hits and grd narrows to 한국어
PASS  T105-KO-4 r reaches 값/글/국 and q reaches only 밥
PASS  T105-KO-5 a literal 한글 query keeps the exact Korean match
PASS  T105-KO-6 gksrmf scrolls offscreen to the Korean needle
PASS  no page errors
15/15 passed
A3-features EXIT:0
```

Exit code: `0` — 15/15 passed, 0 failed, 0 skipped.

### A3-3 `npm run test:matrix` (595/595)

Command:

```sh
cd tests && PORT=8923 npm run test:matrix; code=$?; echo "A3-matrix EXIT:$code"
```

Raw output:

```text
> test:matrix
> xvfb-run -a -s '-screen 0 1400x900x24' node e2e-matrix.mjs

matrix: 595 cases selected (registered 595)
planned by category: shortcuts=141 motions=188 flash=136 scroll=31 modal=19 input=16 shadow=7 ime=57
ok 25/595
ok 50/595
ok 75/595
ok 100/595
ok 125/595
ok 150/595
ok 175/595
ok 200/595
ok 225/595
ok 250/595
ok 275/595
ok 300/595
ok 325/595
ok 350/595
ok 375/595
ok 400/595
ok 425/595
ok 450/595
ok 475/595
ok 500/595
ok 525/595
ok 550/595
ok 575/595
ok 595/595

---- matrix summary ----
shortcuts  141/141 passed, 0 failed
motions    188/188 passed, 0 failed
flash      136/136 passed, 0 failed
scroll     31/31 passed, 0 failed
modal      19/19 passed, 0 failed
input      16/16 passed, 0 failed
shadow     7/7 passed, 0 failed
ime        57/57 passed, 0 failed
TOTAL 595/595 passed, 0 failed, 0 skipped (347s)
results -> /home/ubuntu/projects/browser-flash-vim-wt/perf/tests/artifacts/matrix-results.json
A3-matrix EXIT:0
```

Exit code: `0` — 595/595 passed, 0 failed, 0 skipped.

## A4. Changed files

Command:

```sh
git diff --stat; echo "---STATUS---"; git status --short
```

Raw output:

```text
 src/indexer.js | 198 +++++++++++++++++++++++++++++++++++++++++++++++++++++----
 1 file changed, 185 insertions(+), 13 deletions(-)
---STATUS---
 M src/indexer.js
?? SPEC-indexer-perf.md
?? VERIFY-indexer-perf.md
?? tests/perf.mjs
```

Tracked file change is only `src/indexer.js` (allowed). `tests/perf.mjs` is the new test (allowed, untracked until Hermes commits). `SPEC-indexer-perf.md` was already untracked in the worktree and was not modified. `VERIFY-indexer-perf.md` is new/untracked.

# ROUND 2 — truncate one-line text nodes

Worktree root: `/home/ubuntu/projects/browser-flash-vim-wt/perf`

## R2. Change summary

- `tests/perf.mjs`: added `/truncate` fixture (3 spans with `width:152px; height:20px; overflow:hidden; white-space:nowrap; text-overflow:ellipsis`, contents 29,000 / 16,000 / 8,000 chars; same 40-row sidebar + 700ms mutation) plus an independent main-world visible-match oracle using `Range.getBoundingClientRect`, 5% viewport bounds and ancestor overflow clips. Output now includes both `heavy` and `truncate` results.
- `src/indexer.js`: R2-1 horizontal culling for single-line LTR text nodes. A long node is treated as one line when `wholeDocRect.height <= lineHeightFor(node) * 1.5`; when it overflows the horizontal intersection of index bounds and `clipRectFor(parent)`, binary searches (same `entry.rects` cache + neighbor fallback, conservative boundary inclusion) narrow `lo..hi` along x before measuring. RTL and multi-line nodes keep the previous window / `MAX_CHARS` behavior.
- Measurement note: the R1 slow path on `/truncate` is the initial indexer rebuild, which finishes before the state flips to `index.chars > 0`; the `/truncate` scenario therefore gates on boot long tasks plus the 5s post-boot window (`bootLongtask*` and `idleLongtask*` are also reported separately). `/heavy` keeps its R1 post-boot-only gate unchanged.

## R2-before (`src/indexer.js` ROUND 1 only, `/truncate` added)

Command:

```sh
cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs; code=$?; echo "A2_BEFORE EXIT:$code"
```

Raw output:

```json
{"heavy":{"longtaskCount":0,"longtaskMaxMs":0,"longtaskTotalMs":0,"indexChars":5422,"indexLines":86,"searchMatchCount":40,"failures":[],"errors":[],"bootLongtaskCount":1,"bootLongtaskMaxMs":162,"bootLongtaskTotalMs":162,"idleLongtaskCount":0,"idleLongtaskMaxMs":0,"idleLongtaskTotalMs":0},"truncate":{"longtaskCount":1,"longtaskMaxMs":6952,"longtaskTotalMs":6952,"indexChars":489,"indexLines":42,"searchMatchCount":2,"failures":["searchMatchCount (2) != oracleMatchCount (3)","longtaskMaxMs > 120","longtaskTotalMs > 500"],"errors":[],"bootLongtaskCount":1,"bootLongtaskMaxMs":6952,"bootLongtaskTotalMs":6952,"idleLongtaskCount":0,"idleLongtaskMaxMs":0,"idleLongtaskTotalMs":0,"oracleMatchCount":3}}
A2_BEFORE EXIT:1
```

The `/truncate` scenario fails: boot long task 6,952 ms (> 120 ms max, > 500 ms total) and `searchMatchCount` 2 vs visible oracle 3 (the 20,000-char cap stopped before indexing all three truncate spans visibly).

## R2-after (`src/indexer.js` R2-1 implemented)

Command:

```sh
cd tests && xvfb-run -a -s '-screen 0 1400x900x24' node perf.mjs; code=$?; echo "A2_AFTER_FINAL EXIT:$code"
```

Raw output:

```json
{"heavy":{"longtaskCount":0,"longtaskMaxMs":0,"longtaskTotalMs":0,"indexChars":5422,"indexLines":86,"searchMatchCount":40,"failures":[],"errors":[],"bootLongtaskCount":1,"bootLongtaskMaxMs":186,"bootLongtaskTotalMs":186,"idleLongtaskCount":0,"idleLongtaskMaxMs":0,"idleLongtaskTotalMs":0},"truncate":{"longtaskCount":1,"longtaskMaxMs":50,"longtaskTotalMs":50,"indexChars":531,"indexLines":42,"searchMatchCount":3,"failures":[],"errors":[],"bootLongtaskCount":1,"bootLongtaskMaxMs":50,"bootLongtaskTotalMs":50,"idleLongtaskCount":0,"idleLongtaskMaxMs":0,"idleLongtaskTotalMs":0,"oracleMatchCount":3}}
A2_AFTER_FINAL EXIT:0
```

Gates: `/heavy` max 0 ms / total 0 ms; `/truncate` max 50 ms / total 50 ms (≤ 120 / ≤ 500), `indexChars` 531 (> 0), `searchMatchCount` 3 = oracle 3 (≥ 1). Both scenarios pass; exit 0.

## B1. Syntax check

Command:

```sh
for f in src/*.js; do node --check "$f" || exit 1; done; echo "B1 EXIT:$?"
```

Raw output (`node --check` produced no output for any file):

```text
B1 EXIT:0
```

Exit code: `0`.

## B3. Existing suites

### B3-1 `npm test` (53/53)

Command:

```sh
cd tests && PORT=8941 npm test; code=$?; echo "B3-test EXIT:$code"
```

Raw output:

```text
> test
> xvfb-run -a -s '-screen 0 1400x900x24' node e2e.mjs

      cursor char="s" line=0 rect={"x":14,"y":18,"width":7.828125,"height":15}
PASS  T1 cursor exists on page load (normal mode)
PASS  T2 h/l move by character, j/k by line
PASS  T2b j/k stay inside the current column
PASS  T2c j never lands on control characters
PASS  T3 w/b move to word starts
PASS  T4 0 and $ jump to line ends
      M -> center (795,352) char="m"
PASS  T5 M moves to viewport middle
      scroll 0 -> 360 -> 0, cursor y 342 -> 324
PASS  T6 Ctrl+d/Ctrl+u scroll half page, cursor keeps screen anchor
      copied "sideb" (5 chars)
PASS  T7 visual mode selects, y copies to clipboard
      query=fla matches=4 hints=adfg
PASS  T8 flash: multi-char query, hints, label jump
PASS  T8c flash reaches text inside display:contents wrappers
PASS  T38 flash labels: hand-friendly whitelist ordered by match distance
PASS  T8b Escape cancels flash, backspace edits query
PASS  T9 typing inside an input is not intercepted
PASS  T12 e/E/W/B/ge/gE word motions
PASS  T13 ^/g_/$ line edges
PASS  T14 gg/G, 3j/3l/5G counts
PASS  T15 H/M/L screen positions
PASS  T16 f/F/t/T/;/, char find
PASS  T17 % bracket match
PASS  T18 {/} paragraphs, (/) sentences
PASS  T19 */# word search + n/N
PASS  T20 marks m{a-z} and jumps
PASS  T21 Ctrl+o / Ctrl+i jump list
PASS  T22 Ctrl+f/b page scroll, Ctrl+e/y line scroll
PASS  T23 zz/zt/zb cursor screen placement
PASS  T24 V linewise selection, y copies lines, o swaps
PASS  T25 flash inside visual mode extends the selection
PASS  T26 Korean flash query (insertText + IME composition)
PASS  T27 n repeats the last flash query after a jump
PASS  T8c typing a full flash word never triggers a label jump
PASS  T28 IME sink stays focused outside flash and vim keys still work
PASS  T29 Enter clicks the element at the cursor
PASS  T30 gi/gI focus inputs
PASS  T31 jump-list panel shows entries and gJ toggles it
PASS  T32 arrows/Space/Home/End keep working with the sink focused
PASS  T33 flash hints anchor on the word start and cover it
PASS  T34 Ctrl+d/u scroll the container under the cursor
PASS  T35 Korean IME entry/toggle matrix
PASS  T36 flash works inside a focus-trapped modal
PASS  T10 popup toggle disables and re-enables the extension live
PASS  T11 page text untouched, no extra hosts, no errors
PASS  T37 global command/message toggle updates content, toast, and popup
PASS  T39 toolbar badge mirrors the enabled state
PASS  T40 Alt+F turns the extension on and enters flash; real inputs keep typing
PASS  T41 toggle toast is visible while the overlay is OFF
PASS  T42 persistent status badge stays visible ON and OFF
PASS  T43 pre-entry composition does not leak into flash query
PASS  T44 first jamo right after entry is kept
PASS  T45 pill tracks live IME composition
PASS  T46 g prefix menu
PASS  T47 z/char prefix menu
PASS  T48 every remaining two-step prefix shows a menu

---- summary ----
PASS  T1 cursor exists on page load (normal mode)
PASS  T2 h/l move by character, j/k by line
PASS  T2b j/k stay inside the current column
PASS  T2c j never lands on control characters
PASS  T3 w/b move to word starts
PASS  T4 0 and $ jump to line ends
PASS  T5 M moves to viewport middle
PASS  T6 Ctrl+d/Ctrl+u scroll half page, cursor keeps screen anchor
PASS  T7 visual mode selects, y copies to clipboard
PASS  T8 flash: multi-char query, hints, label jump
PASS  T8c flash reaches text inside display:contents wrappers
PASS  T38 flash labels: hand-friendly whitelist ordered by match distance
PASS  T8b Escape cancels flash, backspace edits query
PASS  T9 typing inside an input is not intercepted
PASS  T12 e/E/W/B/ge/gE word motions
PASS  T13 ^/g_/$ line edges
PASS  T14 gg/G, 3j/3l/5G counts
PASS  T15 H/M/L screen positions
PASS  T16 f/F/t/T/;/, char find
PASS  T17 % bracket match
PASS  T18 {/} paragraphs, (/) sentences
PASS  T19 */# word search + n/N
PASS  T20 marks m{a-z} and jumps
PASS  T21 Ctrl+o / Ctrl+i jump list
PASS  T22 Ctrl+f/b page scroll, Ctrl+e/y line scroll
PASS  T23 zz/zt/zb cursor screen placement
PASS  T24 V linewise selection, y copies lines, o swaps
PASS  T25 flash inside visual mode extends the selection
PASS  T26 Korean flash query (insertText + IME composition)
PASS  T27 n repeats the last flash query after a jump
PASS  T8c typing a full flash word never triggers a label jump
PASS  T28 IME sink stays focused outside flash and vim keys still work
PASS  T29 Enter clicks the element at the cursor
PASS  T30 gi/gI focus inputs
PASS  T31 jump-list panel shows entries and gJ toggles it
PASS  T32 arrows/Space/Home/End keep working with the sink focused
PASS  T33 flash hints anchor on the word start and cover it
PASS  T34 Ctrl+d/u scroll the container under the cursor
PASS  T35 Korean IME entry/toggle matrix
PASS  T36 flash works inside a focus-trapped modal
PASS  T10 popup toggle disables and re-enables the extension live
PASS  T11 page text untouched, no extra hosts, no errors
PASS  T37 global command/message toggle updates content, toast, and popup
PASS  T39 toolbar badge mirrors the enabled state
PASS  T40 Alt+F turns the extension on and enters flash; real inputs keep typing
PASS  T41 toggle toast is visible while the overlay is OFF
PASS  T42 persistent status badge stays visible ON and OFF
PASS  T43 pre-entry composition does not leak into flash query
PASS  T44 first jamo right after entry is kept
PASS  T45 pill tracks live IME composition
PASS  T46 g prefix menu
PASS  T47 z/char prefix menu
PASS  T48 every remaining two-step prefix shows a menu
53/53 passed
```

Exit code: `0` — 53/53 passed, 0 failed, 0 skipped.

### B3-2 `npm run test:features` (15/15)

Command:

```sh
cd tests && PORT=8942 npm run test:features; code=$?; echo "B3-features EXIT:$code"
```

Raw output:

```text
> test:features
> xvfb-run -a -s '-screen 0 1400x900x24' node e2e-105.mjs

PASS  T105-1 offscreen query scrolls to the nearest match
PASS  T105-2 g f link hints click a link; Esc cancels
PASS  T105-3 g F opens a link hint in a new tab
PASS  T105-4 ? opens help, Esc closes, visual survives
PASS  T105-5 options page changes hint size live
PASS  T105-6 empty text fields show the hint in their placeholder
PASS  T105-7 menu hints after the 52-candidate cap
PASS  T105-KO-1 gksrmf types the full 두벌식 keys and jumps to 한글
PASS  T105-KO-2 g reserves r for the 초성 extension and gr matches both words
PASS  T105-KO-2b compat jamo ㅎㄱ maps through 초성 and matches both words
PASS  T105-KO-3 gr is two 초성 hits and grd narrows to 한국어
PASS  T105-KO-4 r reaches 값/글/국 and q reaches only 밥
PASS  T105-KO-5 a literal 한글 query keeps the exact Korean match
PASS  T105-KO-6 gksrmf scrolls offscreen to the Korean needle
PASS  no page errors

---- summary ----
PASS  T105-1 offscreen query scrolls to the nearest match
PASS  T105-2 g f link hints click a link; Esc cancels
PASS  T105-3 g F opens a link hint in a new tab
PASS  T105-4 ? opens help, Esc closes, visual survives
PASS  T105-5 options page changes hint size live
PASS  T105-6 empty text fields show the hint in their placeholder
PASS  T105-7 menu hints after the 52-candidate cap
PASS  T105-KO-1 gksrmf types the full 두벌식 keys and jumps to 한글
PASS  T105-KO-2 g reserves r for the 초성 extension and gr matches both words
PASS  T105-KO-2b compat jamo ㅎㄱ maps through 초성 and matches both words
PASS  T105-KO-3 gr is two 초성 hits and grd narrows to 한국어
PASS  T105-KO-4 r reaches 값/글/국 and q reaches only 밥
PASS  T105-KO-5 a literal 한글 query keeps the exact Korean match
PASS  T105-KO-6 gksrmf scrolls offscreen to the Korean needle
PASS  no page errors
15/15 passed
```

Exit code: `0` — 15/15 passed, 0 failed, 0 skipped.

### B3-3 `npm run test:matrix` (595/595)

Command:

```sh
cd tests && PORT=8943 npm run test:matrix; code=$?; echo "B3-matrix EXIT:$code"
```

Raw output:

```text
> test:matrix
> xvfb-run -a -s '-screen 0 1400x900x24' node e2e-matrix.mjs

matrix: 595 cases selected (registered 595)
planned by category: shortcuts=141 motions=188 flash=136 scroll=31 modal=19 input=16 shadow=7 ime=57
ok 25/595
ok 50/595
ok 75/595
ok 100/595
ok 125/595
ok 150/595
ok 175/595
ok 200/595
ok 225/595
ok 250/595
ok 275/595
ok 300/595
ok 325/595
ok 350/595
ok 375/595
ok 400/595
ok 425/595
ok 450/595
ok 475/595
ok 500/595
ok 525/595
ok 550/595
ok 575/595
ok 595/595

---- matrix summary ----
shortcuts  141/141 passed, 0 failed
motions    188/188 passed, 0 failed
flash      136/136 passed, 0 failed
scroll     31/31 passed, 0 failed
modal      19/19 passed, 0 failed
input      16/16 passed, 0 failed
shadow     7/7 passed, 0 failed
ime        57/57 passed, 0 failed
TOTAL 595/595 passed, 0 failed, 0 skipped (312s)
results -> /home/ubuntu/projects/browser-flash-vim-wt/perf/tests/artifacts/matrix-results.json
```

Exit code: `0` — 595/595 passed, 0 failed, 0 skipped.

## B4. Changed files (ROUND 2)

Command:

```sh
git diff --stat; echo "---STATUS---"; git status --short
```

Raw output:

```text
 src/indexer.js | 241 +++++++++++++++++++++++++++++++++++++++++++++++++++++----
 1 file changed, 228 insertions(+), 13 deletions(-)
---STATUS---
 M src/indexer.js
?? SPEC-indexer-perf-round2.md
?? SPEC-indexer-perf.md
?? VERIFY-indexer-perf.md
?? tests/perf.mjs
```

Tracked source change is only `src/indexer.js` (allowed). `tests/perf.mjs` is the updated perf test (allowed, untracked). `VERIFY-indexer-perf.md` is updated; spec files are untracked/read-only.
