# SPEC4-A — scroll the container under the cursor + clip-aware text index

Base: current `main` (v3, 37/37 E2E). Work only in this worktree. Do not edit `tests/`, `SPEC*.md`.
Own `src/indexer.js` and the scroll-related functions in `src/content.js`. Do **not** touch flash/IME
input, focus sink, modal logic (another agent owns those).

## Why

`wonchan.kr/s25` has two scroll contexts: the document (2733px) and the sidebar file tree
(`[data-slot=sidebar-content]`, 255×255, `overflow:auto`, `scrollHeight 4715`, `tabIndex=-1`).
`Ctrl+d/u` calls `window.scrollBy`, so the tree never moves. Also, the indexer does not respect
overflow clipping: rows scrolled out of the tree are still indexed if their rects intersect the
window.

## A1. Scroll target

Add `scrollTargetForCursor()`:
- If `cursorChar` exists, walk up from `cursorChar.node.parentElement` to `body`.
- Return the first ancestor whose computed `overflow-y` is `auto|scroll` and
  `scrollHeight > clientHeight + 1`, whose client rect contains the cursor rect (intersects).
- Otherwise return `null` (meaning the window).

## A2. Scroll commands use the target

For every scroll path in `src/content.js`:
- `scrollAndReanchor(delta, keepCharacter)`: if target element, set
  `target.scrollTop += delta` (clamp), then rebuild the index and re-anchor the cursor to the same
  point **relative to the target's client rect** (like the window version, but with the element's
  rect). If no target, keep the current window behavior exactly.
- `scrollHalfPage` / `scrollFullPage` / `scrollLine`: use the target's `clientHeight` / line height.
- `scrollCursorLine` (`zz`/`zt`/`zb`): scroll the target (or window) so the cursor line is
  center/top/bottom of the **target's client rect**.
- `moveViewportLine` (`H`/`M`/`L`): use the target's client rect for top/middle/bottom, then nearest
  char at desiredX.
- Uncounted `G`/`gg`: if target element, set `target.scrollTop = target.scrollHeight / 0`, rebuild,
  then pick the last/first indexed line inside that target. Save the jump origin before scrolling
  (existing rule). If no target, keep document behavior.
- `ensureVisible()`: walk up from the cursor's element through scrollable ancestors and adjust each
  `scrollTop` minimally so the cursor rect is inside that ancestor's client rect; then the window.
  Rebuild after adjustments and re-find the cursor key.
- `j`/`k` at the target's edge: if no line exists in that direction, scroll the target by ~3 line
  heights and retry once (optional but preferred); never scroll the window when the cursor is in a
  target container.

## A3. Clip-aware indexing

In `src/indexer.js`:
- Compute a per-text-node **clip rect** = intersection of the window viewport and every ancestor
  (up to `body`) whose computed `overflow-x`/`overflow-y` is `auto|scroll|hidden|clip`, using that
  ancestor's `getBoundingClientRect()`. Cache rects per element within one rebuild.
- A grapheme is indexed only if its rect intersects both the window bounds (with the existing 25%
  margin) **and** the clip rect. This must exclude rows scrolled out of `#scroll-box` / sidebar
  trees and hidden tabs.
- Add `setRoot(element)` (default `document.body`) so another feature can index only a modal
  subtree. `rebuild()` walks `this.root` instead of `document.body`. `setRoot` triggers a rebuild.
- Keep all existing line grouping, blockKey, absIndex, cap, mutation/scroll/resize observers.
- Performance: clip computation must not multiply per-character `getComputedStyle`; cache per
  element per rebuild.

## A4. Acceptance (Hermes runs Chrome E2E; do not edit tests)

- `tests/fixture.html#scroll-box` (offscreen fixed 250×200, 40 rows) is shown by the test. Click a
  row, `Ctrl+d`: `#scroll-box.scrollTop` increases by ~clientHeight/2 and `window.scrollY` stays
  unchanged; `Ctrl+u` reverses. `zz/zt/zb` move the cursor line inside the box's client rect.
- `j` at the bottom visible row scrolls the box, not the window.
- Hints do **not** include `#scroll-box` rows outside its 200px client rect (clipped rows), and
  `M`/`H`/`L` do not jump outside the target when the cursor is inside it.
- Existing 37 E2E checks still pass.
- `node --check` every js.

## Self-check

Inject the fixture, show `#scroll-box`, click row 3, dispatch Ctrl+d, assert box.scrollTop changed
and window.scrollY did not; scroll the box and assert `state.index.chars` excludes clipped rows.
Report files changed, the diff summary, and commands. Do not claim Chrome E2E.
