# SPEC v3 — click at cursor, persistent IME sink, jump-list panel, input focus

The v2 extension passes 31/31 E2E. This round adds four user-requested features. Keep every
existing behavior and the debug-state contract. `tests/e2e.mjs` and `tests/fixture.html` are Hermes
owned (the fixture already has `#text-input2` and `#p-click` with a link/button + `window.__clicks`);
do not edit them, `SPEC.md`, `SPEC2.md`, or `SPEC3.md`.

## 1. Click at the cursor — `Enter` in normal/visual

- `Enter` in `normal`, `visual`, `visual-line` triggers a synthetic left click at the cursor's
  viewport center. In `flash`, `Enter` keeps meaning "jump to nearest match".
- Find the element with `document.elementFromPoint(cx, cy)`. Dispatch a realistic sequence on that
  element: `pointerdown`, `mousedown`, `pointerup`, `mouseup`, then a `click` MouseEvent with the
  same `clientX/clientY` (bubbles, cancelable, composed, button 0). If `PointerEvent` is missing,
  fall back to mouse events only. Do not use `.click()` alone (handlers that read coordinates).
- The click must fire page handlers on `<a>`, `<button>`, `<input>`, `[role=button]` (it bubbles from
  the point element). Links with `preventDefault()` must not navigate.
- `lastAction: 'click-at-cursor'`; no mode change; `state.pending` unaffected.
- Ignore when the point is null or on our own host.

## 2. IME sink — 한/영 toggle must work outside flash

Root cause: the IME is only active while a text input has focus, and we only focus our hidden input
inside flash. Keep the hidden input (the "IME sink") focused whenever the extension is enabled and
the page has no real editable focus.

- Reuse the existing shadow `<input>` (add `tabindex="-1"`, `autocomplete="off"`,
  `autocapitalize="off"`, `spellcheck="false"`, `inputmode="text"` if missing).
- Focus policy:
  - on boot, and after every flash exit/jump, `focusSink()` with `{preventScroll:true}`;
  - `focusout` of the sink (and `focusout` of real editables): after `setTimeout(0)`, if enabled and
    `document.activeElement` is `body`/`documentElement`/null, refocus the sink. If focus moved to a
    real editable or any page element, leave it;
  - `window.focus` / `visibilitychange` (visible) also refocus when nothing real is focused.
- `isEditable()` must keep treating the sink as non-editable (the host is `document.activeElement`;
  also guard with `host.shadowRoot.activeElement === flashInput`). Normal-mode vim keys must keep
  working while the sink is focused (that is the default state after boot).
- Outside flash, clear the sink value on `input` when not composing and on `compositionend`; never
  let typed characters leak into the page. During flash, keep the existing query-from-input logic.
- Because the sink captures arrow/space keys, add normal/visual mappings (preventDefault):
  `ArrowLeft/Right/Up/Down` → `h`/`l`/`k`/`j`, `Home`/`End` → `0`/`$`,
  `PageDown`/`PageUp` → `Ctrl+f`/`Ctrl+b`, `Space`/`Shift+Space` → page down/page up,
  `Backspace` → `h`. These must not run while a real editable is focused.
- `Escape` while a real editable (`input`, `textarea`, `select`, `[contenteditable]`, not the sink)
  is focused: blur it, refocus the sink, `lastAction: 'blur-input'`, preventDefault. This returns to
  normal mode.

## 3. Jump-list panel

The jump list exists (`Ctrl+o/i`) but has no UI. Add a visible panel.

- `pushJump()` entries become `{key, text, line, abs}` where `text` is the current line's text
  (first 80 chars) and `line` its `lineIndex` at push time. Update `jumpListMove()` to read `.key`.
- Render `#jump-panel` in the shadow root (fixed top-right, max-width 380px, dark translucent,
  orange border, 11–12px monospace, `pointer-events:none`). Title `Jumps`, rows:
  - back entries oldest→newest, prefix `▶` on the newest (the jump origin used by Ctrl+o);
  - forward entries after a dimmed `forward ─` separator;
  - show at most 10 entries total; empty state `No jumps yet`.
- Show the panel for 1800 ms after every `Ctrl+o`/`Ctrl+i` navigation (timer resets on each press).
  `gJ` toggles a persistent panel; `Escape` or a second `gJ` hides it. `gJ` with no entries shows
  the empty state.
- Debug state: add
  ```jsonc
  "jumpList": { "visible": true,
                "back":     [ { "text": "alpha beta gamma", "line": 6 } ],
                "forward":  [ { "text": "voluptatem", "line": 16 } ] }
  ```
  capped to 8 entries per direction. Keep `jumpBack`/`jumpForward` counts.

## 4. Focus an input — `gi` / `gI`

- Focusable targets: `input:not([type=hidden]):not([disabled]):not([readonly])`,
  `textarea:not([disabled]):not([readonly])`, `select:not([disabled])`,
  `[contenteditable="true"]`, `[role="textbox"]`, visible (`checkVisibility`, nonzero rect).
- `gi`: focus the first target in document order; `gI`: focus the last. Scroll it into view and
  focus it (`preventScroll` not required). Show a toast `Focused <id|tag>` for ~1.2 s.
- No target → toast `No input found`, no state change.
- After focusing a real input, vim keys are not intercepted (existing behavior); `Escape` blurs it
  and returns focus to the sink (see §2).
- `lastAction: 'focus-input'`.

## 5. Debug state additions

Keep existing fields, add `lastAction` values above and `jumpList` (§3). `imeSinkFocused` is not
required in the state — the E2E reads `host.shadowRoot.activeElement.id` (`flash-input`).

## 6. Acceptance (Hermes runs in Chromium; do not touch tests)

- Existing 31 checks, with the sink focused at boot: all vim keys still work; clicking `#text-input`
  gives it focus; typing works.
- `Escape` in `#text-input` → sink focused, then `j` moves the cursor (E2E).
- Flash enter/exit leaves the sink focused (`shadowRoot.activeElement.id === 'flash-input'`).
- ArrowDown moves one line; Space scrolls roughly one page down, Shift+Space back.
- `gi` → `document.activeElement.id === 'text-input'`; `gI` → `text-input2`; Escape returns.
- Flash to `click link target`, `Enter` → `window.__clicks` contains `link` and the URL hash did not
  change. Flash to `click button target`, `Enter` → `button`.
- `Ctrl+o` after `G`: `jumpList.visible` true, back/forward arrays populated, panel rows include
  `alpha beta`; hidden after ~2 s. `gJ` toggles it.
- Page `innerText` unchanged, one host, no pageerrors.

## 7. Self-check for omp

- `node --check` every js.
- Injected fixture: assert the sink gets focus after boot, `j` still moves; `Enter` on the link fires
  the click handler; `gi` focuses `#text-input`; `gJ` shows the panel.
- Report files changed, deviations, commands. Do not claim Chrome E2E.
