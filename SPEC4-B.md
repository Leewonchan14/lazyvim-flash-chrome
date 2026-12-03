# SPEC4-B — Korean IME entry/toggle fixes + flash inside modals

Base: current `main` (v3, 37/37 E2E). Work only in this worktree. Do not edit `tests/`, `SPEC*.md`.
Own the flash input/composition handlers and the focus/modal logic in `src/content.js` and
`src/render.js`. Do **not** touch the scroll functions or `src/indexer.js` internals (another agent
adds `indexer.setRoot`; call it only if it exists).

## B1. Entering flash in Korean mode must not leave `ㄴ` in the query

Reproduced in Chromium with CDP: sink focused, `Input.imeSetComposition({text:'ㄴ'})`, press `s`
(enters flash), then commit the composition → `state.flash.query === "ㄴ"`, matchCount 0. The entry
key's jamo must be discarded.

- On `enterFlash()`, record `entryAt = performance.now()`, `entryCode = last key code`, clear the
  input value and selection, keep the sink focused (do **not** blur — IME mode must survive).
- Add a guard: while `performance.now() < entryAt + 400`, if an `input`/`compositionend` event makes
  the query a **lone compatibility jamo** (`/^[\u3131-\u318E]$/`) or empty, clear the input and keep
  `flash.query === ''`. Do not drop real syllables (`가`, `플`, `플래시`) or Latin text.
- On the keyup of the entering key (one-shot window keyup), if flash is active and the query is a
  lone jamo, clear it. This catches IME commits that arrive after keydown.
- After the guard, normal composition input applies.

## B2. Han/Eng toggle inside flash must leave no residue

- After `compositionend` in flash, if the whole query is a lone compatibility jamo and
  `matchCount === 0`, clear the input/query (a toggle-committed jamo is not searchable). Composed
  syllables and mixed queries are kept.
- Track `flash.composing` from `compositionstart`/`compositionend`; expose it in the debug state.
  Ignore label jumps while `event.isComposing` (already) and do not interpret IME keys as labels.
- **Never** `preventDefault`/`stopPropagation` for IME toggle keys: `key` in
  `['HangulMode','Process','Alt','AltGraph']`, or `code` in
  `['Lang1','Lang2','AltRight','AltLeft']`. `handleFlashKeydown` must return false for them so the
  OS/IME handles them, and the sink must remain focused.
- `Escape` during an active composition: clear the input/query, then exit flash; no jamo is committed
  into the page or the next query.
- After `exitFlash`, clear the value and keep the sink focused. Re-entering flash must start empty.
- Korean composition must update matches live: `플` → `플래` → `플래시` for visible `플래시` text
  (matchCount 2 in the fixture when `#p-ko` is in view).

## B3. Flash mode inside modals

Repro (fixture `#test-modal`): clicking `#open-test-modal` shows a `role=dialog aria-modal=true`
panel and focuses `#modal-input`; a document-level focus trap refocuses that input whenever focus
leaves the panel. Result: pressing `s` types into the input (extension ignores keys while an editable
is focused), and `Escape` cannot move focus to the IME sink because the trap steals it back.

Implement:
- **Focus shield:** a window-capture `focusin` listener that, when the event's composed path includes
  our host (or target is the host), calls `stopImmediatePropagation()` so page focus traps never see
  the sink gaining focus. This is what lets `Escape`/auto-focus keep the sink.
- **Modal detection:** find a visible active modal among `dialog[open]`, `[aria-modal="true"]`,
  `[role="dialog"]`, `[role="alertdialog"]` (last visible one). Re-evaluate from a MutationObserver
  (childList + attributes `open`, `data-state`, `aria-modal`, `hidden`) and after clicks; debounce
  into a rAF/short timeout.
- **On modal open:**
  - call `indexer.setRoot(modalEl)` if that method exists (A adds it); otherwise no-op;
  - move the cursor into the modal if it is not already inside: choose the first visible text line
    inside the modal (nearest char to the modal rect's top-left + a small inset), set the cursor;
  - force focus the sink after a tick. For 500 ms after opening, if a `focusin` lands on a real
    editable inside the modal (the modal's autofocus), refocus the sink; after the grace period the
    user can click/`gi` into inputs normally.
  - This makes `s`/flash work immediately after opening a modal, the same as normal mode.
- **Native `<dialog>` only:** when the active modal is a `<dialog>` element, move the overlay host
  into the dialog (`dialog.append(host)`) so it renders in the top layer and is not inert; restore
  the host to `document.documentElement` when it closes. For non-native modals keep the host in
  `documentElement` (its z-index is already above page modals) and rely on the focus shield.
- **On modal close:** `indexer.setRoot(document.body)` if available; restore the host if moved;
  focus the sink again; keep the cursor if still valid.
- Do not break normal pages: when no modal is open, behavior must be identical to v3.

## B4. Debug state

Add `flash.composing` (boolean) and optionally `modal: {open, id}`. Keep all existing fields.

## Acceptance (Hermes runs Chrome E2E; do not edit tests)

- Entry: with a `ㄴ` composition active, `s` → flash query stays empty after the composition commits.
- Flash composition `플`/`플래`/`플래시` updates `query` and `matchCount` live; `Escape` during
  composition exits with no residue; re-entry starts empty.
- Lone-jamo compositionend in flash does not stick (`query` empty, 0 matches).
- IME keys (`HangulMode`, `Process`, `Lang1`, `AltRight`) are not prevented/defaulted by the extension
  and the sink stays focused.
- Modal: open `#test-modal` (input autofocused + focus trap) → sink is focused; `s` enters flash;
  typing `modal alpha` shows hints >0 on modal text; a label jump leaves the cursor inside the modal;
  `Escape` from the modal input returns to the sink; closing the modal restores page behavior.
- Existing 37 E2E checks still pass. `node --check` every js.

## Self-check

Inject the fixture, open the modal, assert `shadowRoot.activeElement.id === 'flash-input'`, dispatch
`s`, assert mode flash, type `modal alpha`, assert flash matches >0. Simulate composition with CDP
where possible. Report files changed, deviations, commands. Do not claim Chrome E2E.
