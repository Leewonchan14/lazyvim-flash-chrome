(function (root) {
  'use strict';

  const HOST_ID = 'lazyvim-flash-host';
  const VERSION = '1.1.6';
  const MAX_COUNT = 999;
  const MAX_QUERY = 40;
  const MAX_JUMPS = 50;
  const MODAL_FOCUS_GRACE_MS = 500;
  const JAMO_ONLY = /^[\u3131-\u318E]$/;
  const IME_KEYS = new Set(['HangulMode', 'Process', 'Alt', 'AltGraph']);
  const PLACEHOLDER_INPUT_TYPES = new Set([
    'text', 'search', 'url', 'tel', 'email', 'password', 'number'
  ]);
  const IME_CODES = new Set(['Lang1', 'Lang2', 'AltRight', 'AltLeft']);
  const MODAL_SELECTOR =
    'dialog[open], [aria-modal="true"], [role="dialog"], [role="alertdialog"]';
  const COUNTABLE_MOTIONS = new Set([
    'h', 'j', 'k', 'l', 'w', 'W', 'b', 'B', 'e', 'E', 'ge', 'gE',
    'G', '{', '}', '*', '#', 'n', 'N', '$', ';', ',', '(', ')'
  ]);
  const REPEATED_MOTIONS = new Set([
    'h', 'j', 'k', 'l', 'w', 'W', 'b', 'B', 'e', 'E', 'ge', 'gE', '{', '}'
  ]);
  const SYMBOL_ACTIONS = new Set(['$', '^', '_', '%', '#', '*', '{', '}', '(', ')', ';', ',', "'", '`', '/']);
  const bootWindow = window;
  if (bootWindow.__vimflashBooted) return;
  if (document.getElementById(HOST_ID)) {
    bootWindow.__vimflashBooted = true;
    return;
  }
  bootWindow.__vimflashBooted = true;

  const host = document.createElement('lazyvim-flash-host');
  host.id = HOST_ID;
  const renderer = root.Renderer.create(host);
  const flashInput = renderer.flashInput;
  document.documentElement.append(host);

  let enabled = true;
  let mode = 'normal';
  let helpOpen = false;
  let hintSize = 16;
  let lastAction = 'init';
  let cursorChar = null;
  let fallbackRect = {
    left: Math.max(0, window.innerWidth / 2 - 4),
    top: Math.max(0, window.innerHeight / 2 - 9),
    width: 8,
    height: 18
  };
  let desiredX = null;
  let visualAnchor = null;
  let flash = null;
  let links = null;
  let sinkComposing = false;
  let cancelingIme = false;
  let compositionStartedAt = 0;
  let pending = '';
  let pendingPrefix = '';
  let countDigits = '';
  let lastFind = null;
  let lastSearch = null;
  const marks = new Map();
  const jumpBack = [];
  const jumpForward = [];
  let jumpPanelPinned = false;
  let jumpPanelTimer = 0;
  let dispatchingCursorClick = false;
  let activatingLink = false;
  let toastText = '';
  let toastTimer = 0;
  let offscreenTimer = 0;
  let offscreenPending = false;
  let offscreenToken = 0;
  let lastState = null;
  let lastKeyCode = '';
  let modalElement = null;
  let modalCheckTimer = 0;
  let modalFocusGraceUntil = 0;
  let renderCache = {
    selectionRects: [],
    matchRects: [],
    hints: [],
    flashQuery: '',
    matchCount: 0
  };
  const indexer = new root.Indexer();
  const help = root.Help?.create(host.shadowRoot, {
    onClose: () => closeHelp(),
    onOptions: () => {
      closeHelp();
      requestOptionsPage();
    }
  });

  function editableElement(element) {
    if (!(element instanceof Element)) return false;
    if (element.matches('input, textarea, select, [role="textbox"]')) return true;
    return element.isContentEditable === true;
  }

  function isEditable() {
    if (host.shadowRoot.activeElement === flashInput) return false;
    if (document.designMode && document.designMode.toLowerCase() === 'on') return true;
    return editableElement(document.activeElement);
  }

  function isEditableTarget(target) {
    if (document.designMode && document.designMode.toLowerCase() === 'on') return true;
    let element = target instanceof Element ? target : target?.parentElement;
    while (element) {
      if (editableElement(element)) return true;
      element = element.parentElement;
    }
    return false;
  }

  function isDocumentUnfocused() {
    const active = document.activeElement;
    return !active || active === document.body || active === document.documentElement;
  }

  function focusSink() {
    if (!enabled || mode === 'links' || isEditable() || !isDocumentUnfocused()) return;
    try {
      flashInput.focus({ preventScroll: true });
    } catch (_) {
      flashInput.focus();
    }
  }

  function scheduleSinkFocus() {
    window.setTimeout(focusSink, 0);
  }

  function forceSinkFocus() {
    if (!enabled) return;
    try {
      flashInput.focus({ preventScroll: true });
    } catch (_) {
      try {
        flashInput.focus();
      } catch (_) {
        // Focus is best-effort in synthetic documents.
      }
    }
  }

  function normalizeHintSize(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return 16;
    return Math.min(24, Math.max(12, Math.round(value)));
  }

  function setHintSize(value) {
    const next = normalizeHintSize(value);
    if (next === hintSize) return;
    hintSize = next;
    renderer.setHintSize(next);
    writeState('hint-size');
  }

  function openHelp() {
    if (!help || helpOpen) return false;
    if (mode !== 'normal' && mode !== 'visual' && mode !== 'visual-line') return false;
    helpOpen = true;
    help.open({ mode });
    writeState('help-open');
    return true;
  }

  function closeHelp() {
    if (!helpOpen) return false;
    helpOpen = false;
    if (help) help.close();
    forceSinkFocus();
    writeState('help-close');
    return true;
  }

  function requestOptionsPage() {
    try {
      if (typeof chrome === 'undefined' || !chrome.runtime?.sendMessage) return false;
      chrome.runtime.sendMessage({ type: 'vimflash:options' }, () => {
        void chrome.runtime.lastError;
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  function isImeToggleKey(event) {
    return IME_KEYS.has(event.key) || IME_CODES.has(event.code);
  }

  function isLoneJamo(text) {
    return JAMO_ONLY.test(text);
  }

  function isVisualActive() {
    return mode === 'visual' || mode === 'visual-line' ||
      (mode === 'flash' && (flash?.returnMode === 'visual' || flash?.returnMode === 'visual-line'));
  }

  function visualLinewise() {
    return mode === 'visual-line' || (mode === 'flash' && flash?.returnMode === 'visual-line');
  }

  function cursorRect() {
    const rect = root.Cursor.rectForChar(cursorChar) || fallbackRect;
    return {
      x: rect.left,
      y: rect.top,
      left: rect.left,
      top: rect.top,
      right: rect.right ?? rect.left + rect.width,
      bottom: rect.bottom ?? rect.top + rect.height,
      width: Math.max(6, rect.width || 0),
      height: Math.max(14, rect.height || 0)
    };
  }

  function getVisualSelection(forceLinewise = false) {
    if (!isVisualActive()) return null;
    return root.Visual.selection(indexer, visualAnchor, cursorChar, forceLinewise || visualLinewise());
  }

  function refreshFlash() {
    if (!flash) return;
    flash.results = root.Flash.match(
      indexer,
      flash.query,
      flash.anchor?.absIndex ?? cursorChar?.absIndex ?? 0
    );
  }

  function resetOffscreenAttempt() {
    // The debug flags stay sticky for the flash session; only the query that
    // was already attempted is forgotten so a new query may try again.
    if (flash) flash.offscreenQuery = '';
  }

  function cancelOffscreenScroll() {
    offscreenToken += 1;
    offscreenPending = false;
    clearTimeout(offscreenTimer);
    offscreenTimer = 0;
  }

  function finishOffscreenScroll(token, query, found) {
    offscreenPending = false;
    if (token !== offscreenToken) return;
    if (mode !== 'flash' || !flash) return;
    indexer.rebuild();
    refreshFlash();
    if (flash.results.matchCount > 0) {
      flash.offscreenScrolled = true;
      flash.offscreenFound = Math.max(flash.offscreenFound || 0, found);
      showToast('Scrolled to nearest match');
      writeState('flash-offscreen');
      return;
    }
    if (flash.query === query) {
      writeState('flash-type');
      return;
    }
    maybeScrollOffscreen();
  }

  function maybeScrollOffscreen() {
    if (!flash || mode !== 'flash') return;
    if (offscreenPending) return;
    if (flash.composing || sinkComposing) return;
    if (Array.from(flash.query).length < 2) return;
    if (flash.results.matchCount !== 0) return;
    if (flash.offscreenQuery === flash.query) return;
    if (!root.Offscreen) return;
    const found = root.Offscreen.findNearest(
      indexer.root || document.body,
      flash.query,
      cursorRect()
    );
    flash.offscreenQuery = flash.query;
    if (!found || !found.element) {
      flash.offscreenFound = 0;
      showToast('No matches');
      writeState('flash-type');
      return;
    }
    flash.offscreenFound = 1;
    try {
      found.element.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch (_) {
      try {
        found.element.scrollIntoView();
      } catch (_) {
        // Scrolling is best-effort in synthetic documents.
      }
    }
    const token = ++offscreenToken;
    const query = flash.query;
    offscreenPending = true;
    clearTimeout(offscreenTimer);
    offscreenTimer = window.setTimeout(() => {
      offscreenTimer = 0;
      finishOffscreenScroll(token, query, 1);
    }, 200);
  }

  function stateObject() {
    const rect = cursorRect();
    const line = cursorChar ? indexer.lines[cursorChar.lineIndex] : null;
    const selection = getVisualSelection();
    const selectedText = selection?.text ?? '';
    const hints = flash ? flash.results.hints.map(item => ({
      label: item.label,
      text: item.text,
      targetRect: {
        x: item.targetRect.x,
        y: item.targetRect.y,
        width: item.targetRect.width,
        height: item.targetRect.height
      },
      labelRect: {
        x: item.labelRect.x,
        y: item.labelRect.y,
        width: item.labelRect.width,
        height: item.labelRect.height
      },
      distance: item.distance,
      absIndex: item.absIndex
    })) : null;
    const linkHints = links ? links.items.map(item => ({
      label: item.label,
      text: item.text,
      targetRect: {
        x: item.rect.x,
        y: item.rect.y,
        width: item.rect.width,
        height: item.rect.height
      },
      labelRect: {
        x: item.labelRect.x,
        y: item.labelRect.y,
        width: item.labelRect.width,
        height: item.labelRect.height
      },
      distance: item.distance,
      absIndex: 0,
      placeholder: Boolean(item.placeholder)
    })) : [];
    const matchRects = [];
    if (flash) {
      for (const item of flash.results.matches) {
        for (const itemRect of item.rects) matchRects.push(itemRect);
      }
    }
    renderCache = {
      selectionRects: selection?.rects || [],
      matchRects,
      hints: links ? linkHints : flash?.results.hints || [],
      flashQuery: links ? '' : flash?.query || '',
      matchCount: links ? links.items.length : flash?.results.matchCount || 0
    };

    return {
      version: VERSION,
      enabled,
      mode,
      helpOpen,
      hintSize,
      pending,
      prefix: pendingPrefix,
      lastAction,
      index: { lines: indexer.lines.length, chars: indexer.chars.length, viewportOnly: true },
      cursor: {
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        char: cursorChar?.text ?? '',
        lineIndex: cursorChar?.lineIndex ?? -1,
        charIndex: cursorChar?.charIndex ?? -1,
        absIndex: cursorChar?.absIndex ?? -1,
        text: line?.text.slice(0, 512) ?? '',
        textLength: line?.text.length ?? 0
      },
      flash: flash ? {
        query: flash.query,
        matchCount: flash.results.matchCount,
        returnMode: flash.returnMode,
        composing: Boolean(flash.composing),
        offscreenScrolled: Boolean(flash.offscreenScrolled),
        offscreenFound: flash.offscreenFound || 0,
        offscreenQuery: flash.offscreenQuery || '',
        hints
      } : null,
      links: links ? {
        count: links.items.length,
        newTab: links.newTab,
        items: links.items.map(item => ({
          label: item.label,
          kind: item.kind,
          rect: {
            x: item.rect.x,
            y: item.rect.y,
            width: item.rect.width,
            height: item.rect.height
          },
          text: item.text,
          placeholder: Boolean(item.placeholder)
        }))
      } : null,
      visual: selection ? {
        anchorAbs: visualAnchor?.absIndex ?? -1,
        span: selection.span,
        linewise: selection.linewise,
        selectedText: selectedText.length <= 2000 ? selectedText : selectedText.slice(0, 2000),
        selectedTextLength: selectedText.length,
        selectedTextTruncated: selectedText.length > 2000
      } : null,
      lastSearch: lastSearch ? { text: lastSearch.text, kind: lastSearch.kind } : null,
      marks: marks.size,
      jumpBack: jumpBack.length,
      jumpForward: jumpForward.length,
      jumpList: {
        visible: isJumpPanelVisible(),
        back: jumpDebugEntries(jumpBack),
        forward: jumpDebugEntries(jumpForward, true)
      },
      modal: { open: Boolean(modalElement), id: modalElement?.id || '' }
    };
  }

  function writeState(action) {
    if (action) lastAction = action;
    const state = stateObject();
    lastState = state;
    host.setAttribute('data-vimflash-state', JSON.stringify(state));
    host.setAttribute('data-vimflash-mode', mode);
    host.setAttribute('data-vimflash-enabled', String(enabled));
    renderer.render({
      enabled,
      mode,
      visualActive: Boolean(renderCache.selectionRects.length),
      cursorRect: cursorRect(),
      editable: isEditable(),
      selectionRects: renderCache.selectionRects,
      matchRects: renderCache.matchRects,
      hints: renderCache.hints,
      flashQuery: renderCache.flashQuery,
      matchCount: renderCache.matchCount,
      linkCount: links ? links.items.length : 0,
      toastText,
      jumpList: state.jumpList,
      prefix: state.prefix
    });
  }

  function nearestOnScreen(x, y, maxDistance = Infinity, live = false) {
    return root.Cursor.nearest(indexer, x, y, maxDistance, true, live);
  }

  function render() {
    if (enabled && cursorChar) {
      const liveRect = root.Cursor.rectForChar(cursorChar);
      if (liveRect && (liveRect.right < 0 || liveRect.left > window.innerWidth ||
          liveRect.bottom < 0 || liveRect.top > window.innerHeight)) {
        cursorChar = nearestOnScreen(
          liveRect.left + liveRect.width / 2,
          liveRect.top + liveRect.height / 2,
          Infinity,
          true
        );
        desiredX = null;
        if (!cursorChar) {
          fallbackRect = {
            left: Math.max(0, window.innerWidth / 2 - 4),
            top: Math.max(0, window.innerHeight / 2 - 9),
            width: 8,
            height: 18
          };
        }
        writeState('scroll');
      }
    }
    renderer.updateCursor({
      enabled,
      mode,
      visualActive: isVisualActive(),
      cursorRect: cursorRect(),
      editable: isEditable()
    });
    requestAnimationFrame(render);
  }

  function onIndexRebuild() {
    const oldCursor = cursorChar;
    const oldRect = root.Cursor.rectForChar(oldCursor);
    const oldKey = root.Cursor.keyFor(oldCursor);
    const oldAnchorKey = root.Cursor.keyFor(visualAnchor);
    const oldFlashKey = root.Cursor.keyFor(flash?.anchor);

    cursorChar = root.Cursor.find(indexer, oldKey);
    if (!cursorChar && oldRect) {
      cursorChar = nearestOnScreen(oldRect.left + oldRect.width / 2, oldRect.top + oldRect.height / 2);
    }
    if (!cursorChar) cursorChar = root.Cursor.firstVisible(indexer);
    if (!cursorChar) {
      fallbackRect = {
        left: Math.max(0, window.innerWidth / 2 - 4),
        top: Math.max(0, window.innerHeight / 2 - 9),
        width: 8,
        height: 18
      };
    }

    visualAnchor = root.Cursor.find(indexer, oldAnchorKey) || (isVisualActive() ? cursorChar : null);
    if (flash) {
      flash.anchor = root.Cursor.find(indexer, oldFlashKey) || cursorChar;
      refreshFlash();
    }

    if (cursorChar) {
      const rect = root.Cursor.rectForChar(cursorChar);
      if (rect && (rect.right < 0 || rect.left > window.innerWidth ||
          rect.bottom < 0 || rect.top > window.innerHeight)) {
        const clamped = nearestOnScreen(rect.left + rect.width / 2, rect.top + rect.height / 2);
        if (clamped) cursorChar = clamped;
      }
    }
    writeState();
  }

  window.addEventListener('focusin', onFocusIn, true);
  if (document.body && typeof MutationObserver === 'function') {
    new MutationObserver(scheduleModalCheck).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['open', 'data-state', 'aria-modal', 'hidden']
    });
  }

  indexer.start(onIndexRebuild);
  indexer.rebuild();
  if (!cursorChar) cursorChar = root.Cursor.firstVisible(indexer);
  focusSink();
  writeState('init');
  scheduleModalCheck();

  function setMode(nextMode) {
    mode = nextMode;
    if (nextMode === 'normal') {
      visualAnchor = null;
      flash = null;
      links = null;
      desiredX = null;
    }
  }

  function clearParser() {
    pending = '';
    pendingPrefix = '';
    countDigits = '';
  }

  function currentCount() {
    return countDigits ? Number(countDigits) : 1;
  }

  function scrollInstant(left, top) {
    try {
      window.scrollBy({ left, top, behavior: 'instant' });
    } catch (_) {
      window.scrollBy(left, top);
    }
  }

  function intersectRect(rect, box) {
    return rect.right >= box.left && rect.left <= box.right &&
      rect.bottom >= box.top && rect.top <= box.bottom;
  }

  function scrollTargetForCursor() {
    if (!cursorChar || !cursorChar.node) return null;
    const rect = root.Cursor.rectForChar(cursorChar) || cursorChar.rect;
    if (!rect) return null;
    let element = cursorChar.node.parentElement;
    while (element && element !== document.body) {
      let style = null;
      try {
        style = getComputedStyle(element);
      } catch (_) {
        style = null;
      }
      if (style && (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          element.scrollHeight > element.clientHeight + 1) {
        const box = element.getBoundingClientRect();
        if (intersectRect(rect, box)) return element;
      }
      element = element.parentElement;
    }
    return null;
  }

  function clampScrollTop(element, value) {
    const max = Math.max(0, element.scrollHeight - element.clientHeight);
    return Math.min(max, Math.max(0, value));
  }

  function nearestInBox(x, y, box, maxDistance = Infinity) {
    let best = null;
    let bestDistance = maxDistance;
    for (const character of indexer.chars) {
      const rect = character.rect;
      if (!rect || !intersectRect(rect, box)) continue;
      const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
      const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
      const distance = Math.hypot(dx, dy);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = character;
      }
    }
    return best;
  }

  function linesInside(element) {
    if (!element) return indexer.lines;
    return indexer.lines.filter(line =>
      line.chars.length && element.contains(line.chars[0].node));
  }

  function ensureVisible() {
    if (!cursorChar) return;
    const key = root.Cursor.keyFor(cursorChar);
    let rect = root.Cursor.rectForChar(cursorChar);
    if (!rect) return;
    let changed = false;
    let element = cursorChar.node?.parentElement || null;
    while (element && element !== document.body) {
      let style = null;
      try {
        style = getComputedStyle(element);
      } catch (_) {
        style = null;
      }
      if (style && (style.overflowY === 'auto' || style.overflowY === 'scroll') &&
          element.scrollHeight > element.clientHeight + 1) {
        const box = element.getBoundingClientRect();
        let delta = 0;
        if (rect.top < box.top) delta = rect.top - box.top;
        else if (rect.bottom > box.bottom) delta = rect.bottom - box.bottom;
        if (delta) {
          const next = clampScrollTop(element, element.scrollTop + delta);
          if (next !== element.scrollTop) {
            element.scrollTop = next;
            changed = true;
            rect = root.Cursor.rectForChar(cursorChar) || rect;
          }
        }
      }
      element = element.parentElement;
    }
    let left = 0;
    let top = 0;
    if (rect.left < 0) left = rect.left;
    else if (rect.right > window.innerWidth) left = rect.right - window.innerWidth;
    if (rect.top < 0) top = rect.top;
    else if (rect.bottom > window.innerHeight) top = rect.bottom - window.innerHeight;
    if (left || top) {
      scrollInstant(left, top);
      changed = true;
    }
    if (changed) {
      indexer.rebuild();
      cursorChar = root.Cursor.find(indexer, key) || cursorChar;
    }
  }

  function setCursor(character, resetDesiredX = true) {
    if (!character) return;
    cursorChar = character;
    if (resetDesiredX) desiredX = null;
    ensureVisible();
  }

  function resolveStoredKey(key) {
    if (!key || !key.node || !key.node.isConnected) return null;
    let ch = root.Cursor.find(indexer, key);
    if (ch) return ch;
    try {
      const r = document.createRange();
      r.setStart(key.node, key.start);
      r.setEnd(key.node, Math.min(key.start + 1, key.node.nodeValue.length));
      const rect = r.getBoundingClientRect();
      window.scrollTo({
        left: Math.max(0, rect.left + window.scrollX - window.innerWidth / 2),
        top: Math.max(0, rect.top + window.scrollY - window.innerHeight / 2),
        behavior: 'instant'
      });
      indexer.rebuild();
    } catch (_) { return null; }
    return root.Cursor.find(indexer, key) ||
      root.Cursor.nearest(indexer, window.innerWidth / 2, window.innerHeight / 2, 300) || null;
  }

  function jumpEntryFor(key, character = cursorChar) {
    if (!key) return null;
    const currentKey = root.Cursor.keyFor(character);
    const resolved = root.Cursor.find(indexer, key);
    const source = resolved || (currentKey?.node === key.node && currentKey.start === key.start ? character : null);
    const line = source ? indexer.lines[source.lineIndex] : null;
    return {
      key,
      text: (line?.text || '').slice(0, 80),
      line: source?.lineIndex ?? -1,
      abs: source?.absIndex ?? -1
    };
  }

  function jumpDebugEntries(entries, newestFirst = false) {
    const recent = entries.slice(-8);
    if (newestFirst) recent.reverse();
    return recent.map(entry => ({ text: entry.text, line: entry.line }));
  }

  function isJumpPanelVisible() {
    return enabled && (jumpPanelPinned || Boolean(jumpPanelTimer));
  }

  function closeJumpPanel() {
    jumpPanelPinned = false;
    window.clearTimeout(jumpPanelTimer);
    jumpPanelTimer = 0;
  }

  function showJumpPanelTemporarily() {
    if (jumpPanelPinned) return;
    window.clearTimeout(jumpPanelTimer);
    jumpPanelTimer = window.setTimeout(() => {
      jumpPanelTimer = 0;
      writeState();
    }, 1800);
  }

  function toggleJumpPanel() {
    if (jumpPanelPinned) {
      closeJumpPanel();
    } else {
      window.clearTimeout(jumpPanelTimer);
      jumpPanelTimer = 0;
      jumpPanelPinned = true;
    }
    writeState('jump-panel');
  }

  function pushJump(key = root.Cursor.keyFor(cursorChar), snapshot = null) {
    if (!key) return;
    jumpBack.push(snapshot || jumpEntryFor(key));
    if (jumpBack.length > MAX_JUMPS) jumpBack.shift();
    jumpForward.length = 0;
  }

  function jumpListMove(backward) {
    const source = backward ? jumpBack : jumpForward;
    const destination = backward ? jumpForward : jumpBack;
    const currentKey = root.Cursor.keyFor(cursorChar);
    const currentEntry = currentKey ? jumpEntryFor(currentKey) : null;
    while (source.length) {
      const entry = source[source.length - 1];
      const target = resolveStoredKey(entry.key);
      if (!target) {
        source.pop();
        continue;
      }
      source.pop();
      if (currentEntry) destination.push(currentEntry);
      if (destination.length > MAX_JUMPS) destination.shift();
      setCursor(target);
      showJumpPanelTemporarily();
      writeState(backward ? 'jump-back' : 'jump-forward');
      return true;
    }
    return false;
  }

  function isWord(character) {
    return Boolean(character && /[\p{L}\p{N}_]/u.test(character.text));
  }

  function isSpace(character) {
    return Boolean(character && /^\s+$/u.test(character.text));
  }

  function wordClass(character, big = false) {
    if (!character || isSpace(character)) return 'space';
    if (big || isWord(character)) return 'word';
    return 'punct';
  }

  function sameRun(first, second, big = false) {
    return Boolean(first && second && first.blockKey === second.blockKey &&
      wordClass(first, big) !== 'space' && wordClass(first, big) === wordClass(second, big));
  }

  function runStart(position, big = false) {
    let i = position;
    while (i > 0 && sameRun(indexer.chars[i - 1], indexer.chars[i], big)) i -= 1;
    return i;
  }

  function runEnd(position, big = false) {
    let i = position;
    while (i + 1 < indexer.chars.length && sameRun(indexer.chars[i], indexer.chars[i + 1], big)) i += 1;
    return i;
  }

  function moveWordForward(big = false) {
    if (!cursorChar) return null;
    let i = cursorChar.absIndex;
    if (!isSpace(indexer.chars[i])) i = runEnd(i, big) + 1;
    while (i < indexer.chars.length && isSpace(indexer.chars[i])) i += 1;
    return indexer.chars[i] || null;
  }

  function moveWordBackward(big = false) {
    if (!cursorChar) return null;
    let i = cursorChar.absIndex;
    if (isSpace(indexer.chars[i])) {
      while (i >= 0 && isSpace(indexer.chars[i])) i -= 1;
    } else {
      const start = runStart(i, big);
      if (start === i) i -= 1;
      else return indexer.chars[start];
    }
    if (i < 0) return null;
    while (i >= 0 && isSpace(indexer.chars[i])) i -= 1;
    return i >= 0 ? indexer.chars[runStart(i, big)] : null;
  }

  function moveWordEnd(big = false) {
    if (!cursorChar) return null;
    let i = cursorChar.absIndex;
    if (isSpace(indexer.chars[i])) {
      while (i < indexer.chars.length && isSpace(indexer.chars[i])) i += 1;
      if (i >= indexer.chars.length) return null;
      return indexer.chars[runEnd(i, big)];
    }
    const end = runEnd(i, big);
    if (end > i) return indexer.chars[end];
    i = end + 1;
    while (i < indexer.chars.length && isSpace(indexer.chars[i])) i += 1;
    return i < indexer.chars.length ? indexer.chars[runEnd(i, big)] : null;
  }

  function movePreviousWordEnd(big = false) {
    if (!cursorChar) return null;
    let i = runStart(cursorChar.absIndex, big) - 1;
    while (i >= 0 && isSpace(indexer.chars[i])) i -= 1;
    return i >= 0 ? indexer.chars[runEnd(i, big)] : null;
  }

  function moveVertical(direction) {
    if (!cursorChar) return null;
    if (desiredX === null) {
      const rect = root.Cursor.rectForChar(cursorChar);
      desiredX = rect ? rect.left + rect.width / 2 : 0;
    }
    const currentLine = indexer.lines[cursorChar.lineIndex];
    if (!currentLine) return null;
    const scopeTarget = scrollTargetForCursor();
    const scope = scopeTarget ? linesInside(scopeTarget) : indexer.lines;
    let bestLine = null;
    let bestScore = Infinity;
    let bestVerticalGap = Infinity;
    let bestHorizontalOverlap = -Infinity;
    for (const line of scope) {
      if (line === currentLine || !line.chars.length) continue;
      const verticalGap = direction > 0
        ? line.top - currentLine.bottom
        : currentLine.top - line.bottom;
      if (direction > 0
        ? line.top < currentLine.bottom - 2
        : line.bottom > currentLine.top + 2) continue;
      const horizontalGap = desiredX < line.left
        ? line.left - desiredX
        : desiredX > line.right ? desiredX - line.right : 0;
      const score = verticalGap + horizontalGap;
      const horizontalOverlap = Math.max(0,
        Math.min(currentLine.right, line.right) - Math.max(currentLine.left, line.left));
      if (score < bestScore ||
          (score === bestScore && (verticalGap < bestVerticalGap ||
            (verticalGap === bestVerticalGap && horizontalOverlap > bestHorizontalOverlap)))) {
        bestLine = line;
        bestScore = score;
        bestVerticalGap = verticalGap;
        bestHorizontalOverlap = horizontalOverlap;
      }
    }
    if (!bestLine) return null;
    let nearest = bestLine.chars[0];
    let distance = Infinity;
    for (const candidate of bestLine.chars) {
      const rect = root.Cursor.rectForChar(candidate) || candidate.rect;
      const nextDistance = Math.abs(rect.left + rect.width / 2 - desiredX);
      if (nextDistance < distance) {
        distance = nextDistance;
        nearest = candidate;
      }
    }
    return nearest;
  }

  function lineEdge(last, nonSpace = false) {
    if (!cursorChar) return null;
    const line = indexer.lines[cursorChar.lineIndex];
    if (!line || !line.chars.length) return null;
    if (!last && !nonSpace) return line.chars[0];
    if (last && !nonSpace) return line.chars[line.chars.length - 1];
    if (last) {
      for (let i = line.chars.length - 1; i >= 0; i -= 1) {
        if (!isSpace(line.chars[i])) return line.chars[i];
      }
      return line.chars[0];
    }
    return line.chars.find(character => !isSpace(character)) || line.chars[0];
  }

  function lineNearestX(line) {
    if (!line?.chars.length) return null;
    if (desiredX === null) {
      const rect = root.Cursor.rectForChar(cursorChar);
      desiredX = rect ? rect.left + rect.width / 2 : 0;
    }
    let nearest = line.chars[0];
    let distance = Infinity;
    for (const character of line.chars) {
      const rect = root.Cursor.rectForChar(character) || character.rect;
      const next = Math.abs(rect.left + rect.width / 2 - desiredX);
      if (next < distance) {
        nearest = character;
        distance = next;
      }
    }
    return nearest;
  }

  function visibleLines() {
    return indexer.lines.filter(line => line.bottom > 0 && line.top < window.innerHeight);
  }

  function moveViewportLine(action) {
    const targetElement = scrollTargetForCursor();
    let visible;
    let box;
    if (targetElement) {
      box = targetElement.getBoundingClientRect();
      visible = linesInside(targetElement).filter(line =>
        line.bottom > box.top && line.top < box.bottom);
    } else {
      box = { top: 0, bottom: window.innerHeight };
      visible = visibleLines();
    }
    if (!visible.length) return null;
    let target;
    if (action === 'H') {
      const full = visible.filter(line => line.top >= box.top && line.bottom <= box.bottom);
      target = (full.length ? full : visible)[0];
    } else if (action === 'L') {
      const full = visible.filter(line => line.top >= box.top && line.bottom <= box.bottom);
      const candidates = full.length ? full : visible;
      target = candidates[candidates.length - 1];
    } else {
      const center = (box.top + box.bottom) / 2;
      target = visible.reduce((best, line) =>
        Math.abs((line.top + line.bottom) / 2 - center) < Math.abs((best.top + best.bottom) / 2 - center)
          ? line : best, visible[0]);
    }
    return lineNearestX(target);
  }

  function lineByNumber(number) {
    if (!indexer.lines.length) return null;
    const line = indexer.lines[Math.max(0, Math.min(indexer.lines.length - 1, number))];
    return line?.chars[0] || null;
  }

  function moveBlock(direction) {
    if (!cursorChar) return null;
    const lineIndex = cursorChar.lineIndex;
    const key = indexer.lines[lineIndex]?.blockKey;
    if (direction > 0) {
      let i = lineIndex + 1;
      while (i < indexer.lines.length && indexer.lines[i].blockKey === key) i += 1;
      return indexer.lines[i]?.chars[0] || null;
    }
    let i = lineIndex;
    while (i >= 0 && indexer.lines[i].blockKey === key) i -= 1;
    if (i < 0) return null;
    const previousKey = indexer.lines[i].blockKey;
    while (i > 0 && indexer.lines[i - 1].blockKey === previousKey) i -= 1;
    return indexer.lines[i]?.chars[0] || null;
  }

  function sentenceStarts() {
    const chars = indexer.chars;
    if (!chars.length) return [];
    const starts = [];
    let first = 0;
    while (first < chars.length && isSpace(chars[first])) first += 1;
    if (first < chars.length) starts.push(first);
    for (let i = 0; i < chars.length; i += 1) {
      if (!/[.!?]/u.test(chars[i].text)) continue;
      const next = chars[i + 1];
      if (next && next.lineIndex === chars[i].lineIndex && !isSpace(next)) continue;
      let start = i + 1;
      while (start < chars.length && isSpace(chars[start])) start += 1;
      if (start < chars.length && starts[starts.length - 1] !== start) starts.push(start);
    }
    return starts;
  }

  function moveSentence(direction, count = 1) {
    if (!cursorChar) return null;
    const starts = sentenceStarts();
    let position = cursorChar.absIndex;
    let target = null;
    for (let step = 0; step < count; step += 1) {
      let next = -1;
      if (direction > 0) {
        const found = starts.find(start => start > position);
        if (found === undefined) break;
        next = found;
      } else {
        let currentSentence = -1;
        for (let i = 0; i < starts.length && starts[i] <= position; i += 1) currentSentence = i;
        if (currentSentence <= 0) break;
        next = starts[currentSentence - 1];
      }
      position = next;
      target = indexer.chars[next];
    }
    return target;
  }

  const BRACKET_OPEN = new Map([['(', ')'], ['[', ']'], ['{', '}']]);
  const BRACKET_CLOSE = new Map([[')', '('], [']', '['], ['}', '{']]);

  function findBracketMatch() {
    if (!cursorChar) return null;
    let start = cursorChar.absIndex;
    let char = indexer.chars[start]?.text;
    if (!BRACKET_OPEN.has(char) && !BRACKET_CLOSE.has(char)) {
      const line = indexer.lines[cursorChar.lineIndex];
      const found = line?.chars.slice(cursorChar.charIndex + 1).find(item =>
        BRACKET_OPEN.has(item.text) || BRACKET_CLOSE.has(item.text));
      if (!found) return null;
      start = found.absIndex;
      char = found.text;
    }
    const forward = BRACKET_OPEN.has(char);
    const stack = [forward ? BRACKET_OPEN.get(char) : BRACKET_CLOSE.get(char)];
    for (let i = start + (forward ? 1 : -1); i >= 0 && i < indexer.chars.length; i += forward ? 1 : -1) {
      const next = indexer.chars[i].text;
      if (forward) {
        if (BRACKET_OPEN.has(next)) stack.push(BRACKET_OPEN.get(next));
        else if (BRACKET_CLOSE.has(next) && next === stack[stack.length - 1]) {
          stack.pop();
          if (!stack.length) return indexer.chars[i];
        }
      } else {
        if (BRACKET_CLOSE.has(next)) stack.push(BRACKET_CLOSE.get(next));
        else if (BRACKET_OPEN.has(next) && next === stack[stack.length - 1]) {
          stack.pop();
          if (!stack.length) return indexer.chars[i];
        }
      }
    }
    return null;
  }

  function findCharOnLine(character, direction, till, count) {
    if (!cursorChar || !character) return null;
    const line = indexer.lines[cursorChar.lineIndex];
    if (!line) return null;
    let position = cursorChar.charIndex;
    let found = null;
    for (let n = 0; n < count; n += 1) {
      found = null;
      for (let i = position + direction; i >= 0 && i < line.chars.length; i += direction) {
        if (line.chars[i].text === character) {
          found = i;
          break;
        }
      }
      if (found === null) return null;
      position = found;
    }
    const destination = position + (till ? -direction : 0);
    return line.chars[destination] || null;
  }

  function applyJump(target, action, resetDesiredX = true) {
    if (target && target !== cursorChar) {
      pushJump();
      setCursor(target, resetDesiredX);
    }
    writeState(action || 'jump');
    return true;
  }

  function repeatMotion(action, count) {
    if (!cursorChar) return;
    let moved = false;
    let jumpPushed = false;
    for (let i = 0; i < count; i += 1) {
      let next = null;
      switch (action) {
        case 'h':
          next = cursorChar.charIndex === 0
            ? null
            : (indexer.chars[cursorChar.absIndex - 1] || null);
          break;
        case 'l': {
          const line = indexer.lines[cursorChar.lineIndex];
          next = !line || cursorChar.charIndex === line.chars.length - 1
            ? null
            : (indexer.chars[cursorChar.absIndex + 1] || null);
          break;
        }
        case 'j': next = moveVertical(1) || scrollEdge(1); break;
        case 'k': next = moveVertical(-1) || scrollEdge(-1); break;
        case 'w': next = moveWordForward(); break;
        case 'W': next = moveWordForward(true); break;
        case 'b': next = moveWordBackward(); break;
        case 'B': next = moveWordBackward(true); break;
        case 'e': next = moveWordEnd(); break;
        case 'E': next = moveWordEnd(true); break;
        case 'ge': next = movePreviousWordEnd(); break;
        case 'gE': next = movePreviousWordEnd(true); break;
        case '}': next = moveBlock(1); break;
        case '{': next = moveBlock(-1); break;
      }
      if (!next || next === cursorChar) break;
      if ((action === '{' || action === '}') && !jumpPushed) {
        pushJump();
        jumpPushed = true;
      }
      cursorChar = next;
      moved = true;
    }
    if (moved) {
      if (action !== 'j' && action !== 'k') desiredX = null;
      ensureVisible();
    }
    writeState('move');
  }

  function normalMotion(action, count = 1, hasCount = Boolean(countDigits)) {
    if (REPEATED_MOTIONS.has(action)) {
      repeatMotion(action, count);
      return true;
    }
    let target = null;
    let originKey = null;
    let originEntry = null;
    switch (action) {
      case '0': target = lineEdge(false); break;
      case '^': target = lineEdge(false, true); break;
      case '$':
        if (hasCount && cursorChar) {
          const line = indexer.lines[Math.min(
            indexer.lines.length - 1,
            cursorChar.lineIndex + count - 1
          )];
          target = line?.chars[line.chars.length - 1] || null;
        } else {
          target = lineEdge(true);
        }
        break;
      case 'g_': target = lineEdge(true, true); break;
      case 'gg':
        if (hasCount) target = lineByNumber(count - 1);
        else {
          originKey = root.Cursor.keyFor(cursorChar);
          originEntry = jumpEntryFor(originKey, cursorChar);
          const scrollTarget = scrollTargetForCursor();
          if (scrollTarget) {
            scrollTarget.scrollTop = 0;
            indexer.rebuild();
            const scoped = linesInside(scrollTarget);
            target = scoped[0]?.chars[0] || null;
          } else {
            window.scrollTo({ top: 0, behavior: 'instant' });
            indexer.rebuild();
            target = lineByNumber(0);
          }
        }
        break;
      case 'G':
        if (hasCount) target = lineByNumber(count - 1);
        else {
          originKey = root.Cursor.keyFor(cursorChar);
          originEntry = jumpEntryFor(originKey, cursorChar);
          const scrollTarget = scrollTargetForCursor();
          if (scrollTarget) {
            scrollTarget.scrollTop = scrollTarget.scrollHeight;
            indexer.rebuild();
            const scoped = linesInside(scrollTarget);
            target = scoped[scoped.length - 1]?.chars[0] || null;
          } else {
            window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
            indexer.rebuild();
            target = lineByNumber(indexer.lines.length - 1);
          }
        }
        break;
      case 'H': case 'M': case 'L': target = moveViewportLine(action); break;
      case '(': case ')': case '%':
        break;
      default: return false;
    }
    if (['gg', 'G'].includes(action) && !hasCount) {
      if (target && target !== cursorChar) {
        pushJump(originKey, originEntry);
        setCursor(target);
      }
      writeState('move');
      return true;
    }
    if (action === '(' || action === ')') return applyJump(moveSentence(action === ')' ? 1 : -1, count), 'move');
    if (action === '%') return applyJump(findBracketMatch(), 'move');
    if (['H', 'M', 'L'].includes(action)) return applyJump(target, 'move', false);
    if (['gg', 'G'].includes(action)) return applyJump(target, 'move');
    if (target) setCursor(target);
    writeState('move');
    return true;
  }

  function scrollAndReanchor(delta, keepCharacter) {
    const target = scrollTargetForCursor();
    const before = cursorRect();
    const point = { x: before.left + before.width / 2, y: before.top + before.height / 2 };
    const key = root.Cursor.keyFor(cursorChar);
    if (target) {
      target.scrollTop = clampScrollTop(target, target.scrollTop + delta);
      indexer.rebuild();
      const box = target.getBoundingClientRect();
      const x = Math.min(box.right, Math.max(box.left, point.x));
      const y = Math.min(box.bottom, Math.max(box.top, point.y));
      if (keepCharacter) {
        const same = root.Cursor.find(indexer, key);
        const rect = root.Cursor.rectForChar(same);
        if (same && rect && intersectRect(rect, box)) {
          cursorChar = same;
        } else {
          cursorChar = nearestInBox(x, y, box, 200) || nearestInBox(x, y, box) || same || cursorChar;
        }
      } else {
        cursorChar = nearestInBox(x, y, box, 200) || nearestInBox(x, y, box) || cursorChar;
      }
    } else {
      scrollInstant(0, delta);
      indexer.rebuild();
      if (keepCharacter) {
        const same = root.Cursor.find(indexer, key);
        const rect = root.Cursor.rectForChar(same);
        if (same && rect && rect.right >= 0 && rect.left <= window.innerWidth &&
            rect.bottom >= 0 && rect.top <= window.innerHeight) {
          cursorChar = same;
        } else {
          cursorChar = nearestOnScreen(point.x, point.y, 200) || nearestOnScreen(point.x, point.y) || same || cursorChar;
        }
      } else {
        cursorChar = nearestOnScreen(point.x, point.y, 200) || nearestOnScreen(point.x, point.y) || cursorChar;
      }
    }
    desiredX = null;
    ensureVisible();
    writeState('scroll');
  }

  function scrollEdge(direction) {
    if (!cursorChar) return null;
    const target = scrollTargetForCursor();
    if (!target) return null;
    const before = cursorRect();
    const point = { x: before.left + before.width / 2, y: before.top + before.height / 2 };
    const step = Math.max(1, (indexer.lines[cursorChar.lineIndex]?.height || 18) * 3);
    const next = clampScrollTop(target, target.scrollTop + direction * step);
    if (next === target.scrollTop) return null;
    const key = root.Cursor.keyFor(cursorChar);
    target.scrollTop = next;
    indexer.rebuild();
    const box = target.getBoundingClientRect();
    const x = Math.min(box.right, Math.max(box.left, point.x));
    const y = Math.min(box.bottom, Math.max(box.top, point.y));
    cursorChar = root.Cursor.find(indexer, key) || nearestInBox(x, y, box) || cursorChar;
    return moveVertical(direction);
  }

  function scrollHalfPage(direction, count = 1) {
    const target = scrollTargetForCursor();
    const page = target ? target.clientHeight : window.innerHeight;
    scrollAndReanchor(direction * page / 2 * count, false);
  }

  function scrollFullPage(direction, count = 1) {
    const target = scrollTargetForCursor();
    const page = target ? target.clientHeight : window.innerHeight;
    const line = cursorChar ? indexer.lines[cursorChar.lineIndex] : null;
    const lineHeight = line?.height || 18;
    scrollAndReanchor(direction * Math.max(0, page - 2 * lineHeight) * count, false);
  }

  function scrollLine(direction, count = 1) {
    const line = cursorChar ? indexer.lines[cursorChar.lineIndex] : null;
    scrollAndReanchor(direction * (line?.height || 18) * count, true);
  }

  function scrollCursorLine(alignment) {
    const line = cursorChar ? indexer.lines[cursorChar.lineIndex] : null;
    if (!line) return;
    const target = scrollTargetForCursor();
    const box = target ? target.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight };
    const delta = alignment === 'center'
      ? (line.top + line.bottom) / 2 - (box.top + box.bottom) / 2
      : alignment === 'top' ? line.top - box.top : line.bottom - box.bottom;
    if (delta) {
      const key = root.Cursor.keyFor(cursorChar);
      if (target) {
        target.scrollTop = clampScrollTop(target, target.scrollTop + delta);
      } else {
        scrollInstant(0, delta);
      }
      indexer.rebuild();
      cursorChar = root.Cursor.find(indexer, key) || cursorChar;
    }
    writeState('scroll');
  }

  function copyVisual(forceLinewise = false) {
    const selected = getVisualSelection(forceLinewise);
    const text = selected?.text || '';
    root.Visual.copy(text, host.shadowRoot);
    setMode('normal');
    showToast('Copied ' + text.length + ' chars');
    writeState('visual-copy');
  }

  function showToast(message, duration = 1200) {
    toastText = message;
    renderer.setToast(message);
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastText = '';
      renderer.setToast('');
    }, duration);
  }

  function focusInput(last) {
    const selector = 'input:not([type="hidden"]):not([disabled]):not([readonly]), ' +
      'textarea:not([disabled]):not([readonly]), select:not([disabled]), ' +
      '[contenteditable="true"], [role="textbox"]';
    const targets = Array.from(document.querySelectorAll(selector)).filter(target => {
      if (target.checkVisibility && !target.checkVisibility()) return false;
      const rect = target.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    const target = last ? targets[targets.length - 1] : targets[0];
    if (!target) {
      showToast('No input found');
      return true;
    }
    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    target.focus();
    showToast('Focused ' + (target.id || target.tagName.toLowerCase()));
    writeState('focus-input');
    return true;
  }

  function modalVisible(element) {
    if (!(element instanceof Element) || !element.isConnected) return false;
    try {
      if (typeof element.checkVisibility === 'function' &&
          element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) === false) {
        return false;
      }
    } catch (_) {
      // Optional visibility flags may be unsupported.
    }
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  }

  function findActiveModal() {
    let active = null;
    for (const element of document.querySelectorAll(MODAL_SELECTOR)) {
      if (modalVisible(element)) active = element;
    }
    return active;
  }

  function firstVisibleCharInModal(element) {
    let best = null;
    let bestLine = Infinity;
    let bestLeft = Infinity;
    for (const character of indexer.chars) {
      if (!element.contains(character.node)) continue;
      const rect = root.Cursor.rectForChar(character);
      if (!rect || (rect.width <= 0 && rect.height <= 0)) continue;
      if (rect.right < 0 || rect.left > window.innerWidth ||
          rect.bottom < 0 || rect.top > window.innerHeight) continue;
      const line = rect.top;
      if (line < bestLine - 4 || (Math.abs(line - bestLine) <= 4 && rect.left < bestLeft)) {
        best = character;
        bestLine = Math.min(line, bestLine);
        bestLeft = rect.left;
      }
    }
    return best;
  }

  function cursorStillValid(character) {
    if (!character || !character.node.isConnected) return false;
    const rect = root.Cursor.rectForChar(character);
    if (!rect) return false;
    if (rect.width <= 0 && rect.height <= 0) return false;
    return rect.right >= 0 && rect.left <= window.innerWidth &&
      rect.bottom >= 0 && rect.top <= window.innerHeight;
  }

  function applyModal(next) {
    modalElement = next;
    if (next) {
      modalFocusGraceUntil = performance.now() + MODAL_FOCUS_GRACE_MS;
      if (next.tagName === 'DIALOG') {
        if (host.parentNode !== next) {
          try {
            next.append(host);
          } catch (_) {
            document.documentElement.append(host);
          }
        }
      } else if (host.parentNode !== document.documentElement) {
        document.documentElement.append(host);
      }
      if (typeof indexer.setRoot === 'function') indexer.setRoot(next);
      else indexer.rebuild();
      if (!cursorChar || !next.contains(cursorChar.node)) {
        const inside = firstVisibleCharInModal(next);
        if (inside) {
          cursorChar = inside;
          desiredX = null;
        }
      }
      forceSinkFocus();
      window.setTimeout(() => {
        if (modalElement === next) forceSinkFocus();
      }, 0);
      writeState('modal-open');
      return;
    }

    if (host.parentNode !== document.documentElement) document.documentElement.append(host);
    if (typeof indexer.setRoot === 'function') indexer.setRoot(document.body);
    else indexer.rebuild();
    if (!cursorStillValid(cursorChar)) {
      cursorChar = root.Cursor.firstVisible(indexer) ||
        nearestOnScreen(window.innerWidth / 2, window.innerHeight / 2, Infinity, true) || null;
      desiredX = null;
    }
    if (!cursorChar) {
      fallbackRect = {
        left: Math.max(0, window.innerWidth / 2 - 4),
        top: Math.max(0, window.innerHeight / 2 - 9),
        width: 8,
        height: 18
      };
    }
    forceSinkFocus();
    writeState('modal-close');
  }

  function scheduleModalCheck() {
    if (modalCheckTimer) return;
    modalCheckTimer = window.setTimeout(() => {
      modalCheckTimer = 0;
      if (enabled) applyModalIfChanged();
    }, 40);
  }

  function applyModalIfChanged() {
    const next = findActiveModal();
    if (next !== modalElement) applyModal(next);
  }

  function pathIncludesHost(event) {
    if (event.target === host) return true;
    return typeof event.composedPath === 'function' && event.composedPath().includes(host);
  }

  function onFocusIn(event) {
    if (pathIncludesHost(event)) {
      event.stopImmediatePropagation();
      return;
    }
    if (!enabled || !modalElement) return;
    if (performance.now() > modalFocusGraceUntil) return;
    const target = event.target;
    if (!(target instanceof Element) || target === host) return;
    if (!modalElement.contains(target) || !editableElement(target)) return;
    window.setTimeout(() => {
      if (enabled && modalElement && performance.now() <= modalFocusGraceUntil) forceSinkFocus();
    }, 0);
  }

  function enterVisual(linewise = false) {
    if (!cursorChar) return;
    visualAnchor = cursorChar;
    mode = linewise ? 'visual-line' : 'visual';
    writeState('visual-enter');
  }

  function enterFlash() {
    if (!cursorChar || mode === 'flash') return;
    const returnMode = mode;
    flash = {
      query: '',
      anchor: cursorChar,
      returnMode,
      composing: false,
      entryAt: performance.now(),
      entryCode: lastKeyCode,
      entryKeyHeld: true,
      entryComposition: false,
      offscreenScrolled: false,
      offscreenFound: 0,
      offscreenQuery: '',
      results: { matches: [], hints: [], matchCount: 0 }
    };
    mode = 'flash';
    flashInput.value = '';
    try {
      flashInput.setSelectionRange(0, 0);
    } catch (_) {
      // An active IME composition may refuse selection updates.
    }
    refreshFlash();
    try {
      flashInput.focus({ preventScroll: true });
    } catch (_) {
      flashInput.focus();
    }
    writeState('flash-enter');
    const entryAt = flash.entryAt;
    window.setTimeout(() => {
      if (flash && flash.entryAt === entryAt) flash.entryKeyHeld = false;
    }, 600);
  }

  function startFlashFromShortcut() {
    if (!enabled) {
      setEnabled(true);
      try {
        if (typeof chrome !== 'undefined' && chrome.storage?.sync?.set) {
          chrome.storage.sync.set({ enabled: true }, () => {
            void chrome.runtime.lastError;
          });
        }
      } catch (_) {
        // Persistence is best-effort; local state is already on.
      }
    }
    if (helpOpen) closeHelp();
    if (mode === 'links') exitLinks('links-exit');
    enterFlash();
  }

  function clearFlashInput() {
    flashInput.value = '';
    try {
      flashInput.setSelectionRange(0, 0);
    } catch (_) {
      // An active IME composition may refuse selection updates.
    }
  }

  function cancelImeComposition() {
    if (cancelingIme) return;
    const wasFocused = host.shadowRoot.activeElement === flashInput;
    cancelingIme = true;
    try {
      flashInput.blur();
      flashInput.value = '';
      if (wasFocused) {
        try {
          flashInput.focus({ preventScroll: true });
        } catch (_) {
          flashInput.focus();
        }
      }
    } finally {
      sinkComposing = false;
      compositionStartedAt = 0;
      if (flash) {
        flash.composing = false;
        flash.entryComposition = false;
      }
      cancelingIme = false;
    }
  }

  function exitFlash(action = 'flash-exit') {
    if (!flash) return;
    cancelOffscreenScroll();
    clearParser();
    const returnMode = flash.returnMode;
    const wasComposing = Boolean(flash.composing || sinkComposing);
    flash = null;
    setMode(returnMode);
    closeJumpPanel();
    if (wasComposing) cancelImeComposition();
    else clearFlashInput();
    focusSink();
    writeState(action);
  }

  function linkText(element) {
    let text = element.getAttribute('aria-label') || element.getAttribute('title') || '';
    if (!text && element.matches('input, textarea')) {
      text = element.value || element.placeholder || element.name || '';
    } else if (!text && element.matches('select')) {
      text = element.selectedOptions?.[0]?.textContent || '';
    }
    if (!text) {
      const image = element.querySelector?.('img[alt]');
      if (image) text = image.alt;
    }
    if (!text) text = element.textContent || '';
    return text.replace(/\s+/g, ' ').trim().slice(0, 80);
  }

  function supportsPlaceholderHint(item) {
    if (item.kind !== 'input') return false;
    const element = item.element;
    if (!element || element.value !== '') return false;
    if (element.tagName === 'TEXTAREA') return true;
    if (element.tagName !== 'INPUT') return false;
    const type = (element.getAttribute('type') || 'text').toLowerCase();
    return PLACEHOLDER_INPUT_TYPES.has(type);
  }

  function restoreLinkPlaceholders() {
    if (!links) return;
    for (const item of links.items) {
      if (!item.placeholder) continue;
      const element = item.element;
      if (element.getAttribute('placeholder') !== item.label) continue;
      if (item.placeholderOriginal === null) element.removeAttribute('placeholder');
      else element.setAttribute('placeholder', item.placeholderOriginal);
    }
  }

  function enterLinks(newTab) {
    if (mode === 'links') return true;
    restoreLinkPlaceholders();
    const items = root.Links.collect(document.body || document.documentElement);
    const origin = cursorRect();
    const originX = origin.left + origin.width / 2;
    const originY = origin.top + origin.height / 2;
    for (const item of items) {
      const centerX = item.rect.left + item.rect.width / 2;
      const centerY = item.rect.top + item.rect.height / 2;
      item.distance = Math.hypot(centerX - originX, centerY - originY);
      item.text = linkText(item.element);
    }
    items.sort((a, b) => a.distance - b.distance);
    const labels = root.Flash.LABELS + root.Flash.LABELS.toUpperCase();
    const width = 16;
    const height = 16;
    for (let i = 0; i < items.length && i < labels.length; i += 1) {
      const item = items[i];
      const left = Math.max(0, Math.min(window.innerWidth - width,
        item.rect.left + item.rect.width / 2 - width / 2));
      const top = Math.max(0, Math.min(window.innerHeight - height,
        item.rect.top + item.rect.height / 2 - height / 2));
      item.label = labels[i];
      item.labelRect = {
        x: left, y: top, left, top, right: left + width, bottom: top + height, width, height
      };
      if (supportsPlaceholderHint(item)) {
        item.placeholder = true;
        item.placeholderOriginal = item.element.getAttribute('placeholder');
        item.element.setAttribute('placeholder', item.label);
      }
    }
    links = { newTab: Boolean(newTab), items: items.slice(0, labels.length) };
    mode = 'links';
    clearParser();
    closeJumpPanel();
    if (host.shadowRoot.activeElement === flashInput) flashInput.blur();
    writeState('links-enter');
    return true;
  }

  function exitLinks(action = 'links-exit') {
    if (mode !== 'links' && !links) return;
    restoreLinkPlaceholders();
    links = null;
    setMode('normal');
    closeJumpPanel();
    focusSink();
    writeState(action);
  }

  function activateLink(item) {
    if (!links) return;
    const newTab = links.newTab;
    const element = item.element;
    const kind = item.kind;
    restoreLinkPlaceholders();
    links = null;
    setMode('normal');
    closeJumpPanel();
    focusSink();
    writeState('links-activate');
    activatingLink = true;
    try {
      if (kind === 'link' && newTab) {
        const href = element.href;
        window.open(typeof href === 'string' && href ? href : item.href, '_blank', 'noopener');
      } else if (kind === 'input') {
        element.focus();
      } else {
        element.click();
      }
    } finally {
      activatingLink = false;
    }
  }

  function handleLinksKeydown(event) {
    const key = typeof event.key === 'string' ? event.key : '';
    if (key === 'Escape' || event.code === 'Escape') {
      exitLinks('links-exit');
    } else if (!event.ctrlKey && !event.altKey && !event.metaKey &&
        Array.from(key).length === 1) {
      const item = links?.items.find(candidate => candidate.label === key);
      if (item) activateLink(item);
    }
    event.preventDefault();
    event.stopPropagation();
  }

  function nearestFlashMatch() {
    if (!flash?.results.matches.length) return null;
    return flash.results.matches.slice().sort((a, b) => a.distance - b.distance ||
      a.char.absIndex - b.char.absIndex)[0];
  }

  function jumpToFlash(character) {
    if (!flash || !character) return;
    if (flash.composing || sinkComposing) cancelImeComposition();
    const returnMode = flash.returnMode;
    const query = flash.query;
    if (character !== cursorChar) pushJump();
    cursorChar = character;
    flash = null;
    setMode(returnMode);
    lastSearch = { text: query, kind: 'literal' };
    desiredX = null;
    clearFlashInput();
    ensureVisible();
    focusSink();
    writeState('flash-jump');
  }

  function handleFlashKeydown(event) {
    if (!flash) return false;
    if (isImeToggleKey(event)) return false;
    if (event.key === 'Escape' || event.code === 'Escape') {
      if (flash.composing || event.isComposing) cancelImeComposition();
      exitFlash('flash-exit');
      return true;
    }
    if (event.key === 'Enter' || event.code === 'Enter' || event.code === 'NumpadEnter') {
      const nearest = nearestFlashMatch();
      if (nearest) jumpToFlash(nearest.char);
      else writeState('flash-enter');
      return true;
    }
    const key = typeof event.key === 'string' ? event.key : '';
    if (!event.isComposing && !flash.composing && !event.ctrlKey && !event.altKey &&
        !event.metaKey && Array.from(key).length === 1 && key >= ' ' && key !== ' ' &&
        flash.results.hints.some(item => item.label === key)) {
      const extended = root.Flash.match(
        indexer,
        flash.query + key,
        flash.anchor?.absIndex ?? cursorChar?.absIndex ?? 0
      );
      if (!extended.matchCount) {
        const hint = flash.results.hints.find(item => item.label === key);
        jumpToFlash(hint.match.char);
        return true;
      }
    }
    return false;
  }

  function entryCompositionActive() {
    if (!flash) return false;
    return (compositionStartedAt > 0 && compositionStartedAt < flash.entryAt) ||
      Boolean(flash.entryComposition);
  }

  function clearEntryComposition() {
    clearFlashInput();
    flash.query = '';
    resetOffscreenAttempt();
    refreshFlash();
    writeState('flash-type');
  }

  function syncFlashQuery(event, fromCompositionEnd = false) {
    if (mode !== 'flash' || !flash) return;
    if (entryCompositionActive()) {
      clearEntryComposition();
      return;
    }
    const characters = Array.from(flashInput.value);
    if (characters.length > MAX_QUERY) {
      flashInput.value = characters.slice(0, MAX_QUERY).join('');
      try {
        flashInput.setSelectionRange(flashInput.value.length, flashInput.value.length);
      } catch (_) {
        // The text input may be in an active IME composition.
      }
    }
    const next = Array.from(flashInput.value).slice(0, MAX_QUERY).join('');
    const previous = flash.query;
    flash.query = next;
    if (next !== previous) resetOffscreenAttempt();
    refreshFlash();
    if (!fromCompositionEnd && previous && !flash.query &&
        event?.inputType?.startsWith('delete')) {
      exitFlash('flash-exit');
      return;
    }
    maybeScrollOffscreen();
    writeState('flash-type');
  }

  flashInput.addEventListener('input', event => {
    if (cancelingIme) {
      event.stopPropagation();
      return;
    }
    if (mode === 'flash' && flash) {
      if (!event.isComposing) flash.composing = false;
      syncFlashQuery(event);
    } else if (!event.isComposing) {
      flashInput.value = '';
    }
    event.stopPropagation();
  });
  flashInput.addEventListener('compositionstart', event => {
    if (cancelingIme) {
      event.stopPropagation();
      return;
    }
    compositionStartedAt = performance.now();
    sinkComposing = true;
    if (mode === 'flash' && flash) {
      flash.composing = true;
      if (flash.entryKeyHeld) flash.entryComposition = true;
      writeState('flash-type');
    }
  });
  flashInput.addEventListener('compositionupdate', event => {
    if (cancelingIme) {
      event.stopPropagation();
      return;
    }
    if (mode === 'flash' && flash) syncFlashQuery(event);
  });
  flashInput.addEventListener('compositionend', event => {
    if (cancelingIme) {
      event.stopPropagation();
      return;
    }
    sinkComposing = false;
    if (mode === 'flash' && flash) {
      flash.composing = false;
      syncFlashQuery(event, true);
      if (flash) flash.entryComposition = false;
      compositionStartedAt = 0;
    } else {
      flashInput.value = '';
      if (flash) flash.composing = false;
      compositionStartedAt = 0;
    }
    event.stopPropagation();
  });
  flashInput.addEventListener('keydown', event => {
    if (isImeToggleKey(event)) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    event.stopPropagation();
  });
  window.addEventListener('keyup', event => {
    if (mode !== 'flash' || !flash || !flash.entryCode) return;
    if (event.code !== flash.entryCode) return;
    flash.entryCode = '';
    flash.entryKeyHeld = false;
    const entryAt = flash.entryAt;
    window.setTimeout(() => {
      if (flash && flash.entryAt === entryAt) flash.entryComposition = false;
    }, 350);
    if (!isLoneJamo(flashInput.value)) return;
    flashInput.value = '';
    flash.query = '';
    refreshFlash();
    writeState('flash-type');
  }, true);
  flashInput.addEventListener('focusout', () => {
    scheduleSinkFocus();
    window.setTimeout(() => {
      if (mode === 'flash' && host.shadowRoot.activeElement !== flashInput) exitFlash('flash-exit');
    }, 0);
  });
  document.addEventListener('focusout', event => {
    if (isEditableTarget(event.target)) scheduleSinkFocus();
  }, true);
  window.addEventListener('focus', focusSink);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') focusSink();
  });

  function pushJumpTo(target, action) {
    if (target && target !== cursorChar) {
      pushJump();
      setCursor(target);
    }
    writeState(action || 'jump');
    return true;
  }

  function markJump(name, exact) {
    const mark = marks.get(name);
    if (!mark) return true;
    const currentKey = root.Cursor.keyFor(cursorChar);
    const currentEntry = currentKey ? jumpEntryFor(currentKey) : null;
    const marked = resolveStoredKey(mark);
    if (!marked) return true;
    const target = exact ? marked : indexer.lines[marked.lineIndex]?.chars[0];
    if (!target) return true;
    if (!currentKey || target.node !== currentKey.node || target.start !== currentKey.start) {
      if (currentEntry) pushJump(currentKey, currentEntry);
      setCursor(target);
    }
    writeState('mark-jump');
    return true;
  }

  function wordAtCursor() {
    if (!cursorChar || !isWord(cursorChar)) return '';
    const blockKey = cursorChar.blockKey;
    let start = cursorChar.absIndex;
    let end = cursorChar.absIndex;
    while (start > 0 && isWord(indexer.chars[start - 1]) && indexer.chars[start - 1].blockKey === blockKey) start -= 1;
    while (end + 1 < indexer.chars.length && isWord(indexer.chars[end + 1]) && indexer.chars[end + 1].blockKey === blockKey) end += 1;
    return indexer.chars.slice(start, end + 1).map(character => character.text).join('');
  }

  function wordOccurrences(query) {
    const wanted = root.Indexer.graphemes(query).map(part => part.text);
    const chars = indexer.chars;
    const found = [];
    if (!wanted.length) return found;
    for (let i = 0; i <= chars.length - wanted.length; i += 1) {
      if (i > 0 && isWord(chars[i - 1]) && chars[i - 1].blockKey === chars[i].blockKey) continue;
      let matches = true;
      for (let j = 0; j < wanted.length; j += 1) {
        if (!isWord(chars[i + j]) || chars[i + j].blockKey !== chars[i].blockKey || chars[i + j].text !== wanted[j]) {
          matches = false;
          break;
        }
      }
      const after = chars[i + wanted.length];
      if (matches && (!isWord(after) || after.blockKey !== chars[i].blockKey)) found.push(chars[i]);
    }
    return found;
  }

  function searchTarget(candidates, direction, count) {
    if (!cursorChar || !candidates.length) return null;
    const current = cursorChar.absIndex;
    const sorted = candidates.slice().sort((a, b) => a.absIndex - b.absIndex);
    const order = direction > 0
      ? sorted.filter(item => item.absIndex > current).concat(sorted.filter(item => item.absIndex <= current))
      : sorted.filter(item => item.absIndex < current).reverse().concat(sorted.filter(item => item.absIndex >= current).reverse());
    return order.length ? order[(count - 1) % order.length] : null;
  }

  function searchWord(direction, count) {
    const text = wordAtCursor();
    if (!text) return true;
    lastSearch = { text, kind: 'word' };
    return pushJumpTo(searchTarget(wordOccurrences(text), direction, count), 'search');
  }

  function searchLast(direction, count) {
    if (!lastSearch?.text) return true;
    let candidates;
    if (lastSearch.kind === 'word') {
      candidates = wordOccurrences(lastSearch.text);
    } else {
      candidates = root.Flash.match(indexer, lastSearch.text, cursorChar?.absIndex ?? 0, true)
        .matches.map(item => item.char);
    }
    return pushJumpTo(searchTarget(candidates, direction, count), 'search');
  }

  function executeCharFind(direction, till, character, count, save = true) {
    if (save) lastFind = { direction, till, character };
    const target = findCharOnLine(character, direction, till, count);
    return pushJumpTo(target, 'char-find');
  }

  function executePrefix(prefix, key, count, event, hasCount) {
    if (prefix === 'g') {
      if (key === 'g') return normalMotion('gg', count, hasCount);
      if (key === 'e' || key === 'E') return normalMotion(key === 'e' ? 'ge' : 'gE', count);
      if (key === '_') return normalMotion('g_', count);
      if (key === 'J') {
        toggleJumpPanel();
        return true;
      }
      if (key === 'f') return enterLinks(false);
      if (key === 'F') return enterLinks(true);
      if (key === 'i' || key === 'I') return focusInput(key === 'I');
      return false;
    }
    if (prefix === 'z') {
      if (key === 'z') scrollCursorLine('center');
      else if (key === 't') scrollCursorLine('top');
      else if (key === 'b') scrollCursorLine('bottom');
      else return false;
      return true;
    }
    if (prefix === 'f' || prefix === 'F' || prefix === 't' || prefix === 'T') {
      const character = typeof event.key === 'string' && Array.from(event.key).length === 1
        ? event.key : key;
      if (!character || character.length > 2 || event.ctrlKey || event.altKey || event.metaKey) return false;
      const direction = prefix === 'f' || prefix === 't' ? 1 : -1;
      return executeCharFind(direction, prefix === 't' || prefix === 'T', character, count);
    }
    if (prefix === 'm') {
      if (!/^[a-z]$/.test(key) || !cursorChar) return false;
      marks.set(key, { node: cursorChar.node, start: cursorChar.start, absIndex: cursorChar.absIndex });
      writeState('mark-set');
      return true;
    }
    if (prefix === "'" || prefix === '`') {
      if (!/^[a-z]$/.test(key)) return false;
      return markJump(key, prefix === '`');
    }
    return false;
  }

  function keyAction(event) {
    if (event.key === 'Escape' || event.code === 'Escape') return 'Escape';
    const key = typeof event.key === 'string' ? event.key : '';
    if (SYMBOL_ACTIONS.has(key)) return key;
    if (/^[A-Za-z]$/.test(key)) return key;
    if (/^Key[A-Z]$/.test(event.code || '')) {
      const letter = event.code.slice(3);
      return event.shiftKey ? letter : letter.toLowerCase();
    }
    if (/^Digit[0-9]$/.test(event.code || '')) {
      const shiftedSymbol = event.shiftKey && /^[\p{P}\p{S}]$/u.test(key);
      return shiftedSymbol ? key : event.code.slice(5);
    }
    return key;
  }

  function startPrefix(action) {
    pendingPrefix = action;
    pending = action;
    writeState('pending');
  }

  function escapeKey() {
    const hadPending = Boolean(pending);
    clearParser();
    closeJumpPanel();
    if (mode === 'links') {
      exitLinks('links-exit');
    } else if (mode === 'flash') {
      exitFlash('flash-exit');
    } else if (mode !== 'normal') {
      setMode('normal');
      writeState('normal');
    } else if (hadPending) {
      writeState('pending-clear');
    } else {
      writeState('normal');
    }
  }

  function handleControl(event, action, count) {
    if (action === 'd' || action === 'u') {
      scrollHalfPage(action === 'd' ? 1 : -1, count);
      return true;
    }
    if (action === 'f' || action === 'b') {
      scrollFullPage(action === 'f' ? 1 : -1, count);
      return true;
    }
    if (action === 'e' || action === 'y') {
      scrollLine(action === 'e' ? 1 : -1, count);
      return true;
    }
    if (action === 'o') return jumpListMove(true);
    if (action === 'i') return jumpListMove(false);
    return false;
  }

  function onKeydown(event) {
    if (!event.defaultPrevented && event.altKey && !event.ctrlKey && !event.metaKey &&
        !event.shiftKey && event.code === 'KeyF') {
      if (isEditable()) return;
      event.preventDefault();
      event.stopPropagation();
      startFlashFromShortcut();
      return;
    }
    if (!enabled || event.defaultPrevented) return;
    if (mode === 'links') {
      handleLinksKeydown(event);
      return;
    }
    if (event.altKey || event.metaKey) return;
    lastKeyCode = event.code || '';
    if (helpOpen) {
      if (event.key === 'Escape' || event.code === 'Escape' || event.key === '?') {
        closeHelp();
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if ((event.key === 'Escape' || event.code === 'Escape') &&
        host.shadowRoot.activeElement !== flashInput && isEditable()) {
      const active = document.activeElement;
      clearParser();
      closeJumpPanel();
      if (active && typeof active.blur === 'function') active.blur();
      clearFlashInput();
      setMode('normal');
      focusSink();
      writeState('blur-input');
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (mode === 'flash') {
      if (host.shadowRoot.activeElement !== flashInput && isEditable()) return;
      if (handleFlashKeydown(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }
    if (isEditable()) return;

    if (!event.ctrlKey && !event.altKey && !event.metaKey && !pendingPrefix && !countDigits &&
        (event.key === '?' || (event.code === 'Slash' && event.shiftKey)) &&
        (mode === 'normal' || mode === 'visual' || mode === 'visual-line')) {
      openHelp();
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    let action = keyAction(event);
    if (action === 'Escape') {
      escapeKey();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (action === '?' && !event.ctrlKey && !pendingPrefix && !countDigits &&
        (mode === 'normal' || mode === 'visual' || mode === 'visual-line')) {
      openHelp();
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.ctrlKey) {
      // Shift+Ctrl chords belong to the page; no extension binding uses them.
      if (event.shiftKey) return;
      // Only the intentional Ctrl+d/u/f/b/e/y/o/i bindings are consumed; every
      // other Ctrl chord belongs to the page/browser, even mid-prefix or count.
      const controlAction = String(action == null ? '' : action).toLowerCase();
      if (!['d', 'u', 'f', 'b', 'e', 'y', 'o', 'i'].includes(controlAction)) return;
    }
    if (action === 'Enter' && !event.ctrlKey &&
        (mode === 'normal' || mode === 'visual' || mode === 'visual-line')) {
      if (clickAtCursor()) writeState('click-at-cursor');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (pendingPrefix) {
      const prefix = pendingPrefix;
      const count = currentCount();
      const hasCount = Boolean(countDigits);
      clearParser();
      if (!executePrefix(prefix, action, count, event, hasCount)) writeState('pending-clear');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    let pageScrollDirection = 0;
    if (!event.ctrlKey) {
      if (action === 'PageDown' || event.code === 'PageDown') pageScrollDirection = 1;
      else if (action === 'PageUp' || event.code === 'PageUp') pageScrollDirection = -1;
      else if (action === ' ' || event.code === 'Space') pageScrollDirection = event.shiftKey ? -1 : 1;
    }
    if (pageScrollDirection) {
      const count = currentCount();
      clearParser();
      scrollFullPage(pageScrollDirection, count);
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (!event.ctrlKey) {
      if (action === 'ArrowLeft') action = 'h';
      else if (action === 'ArrowRight') action = 'l';
      else if (action === 'ArrowUp') action = 'k';
      else if (action === 'ArrowDown') action = 'j';
      else if (action === 'Home') action = '0';
      else if (action === 'End') action = '$';
      else if (action === 'Backspace') action = 'h';
    }

    if (countDigits && /^[0-9]$/.test(action)) {
      countDigits = String(Math.min(MAX_COUNT, Number(countDigits + action)));
      pending = countDigits;
      writeState('pending');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const count = currentCount();
    if (event.ctrlKey) {
      const hadCount = Boolean(countDigits);
      if (hadCount) clearParser();
      if (handleControl(event, action.toLowerCase(), count)) {
        event.preventDefault();
        event.stopPropagation();
      } else if (hadCount) {
        writeState('pending-clear');
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    if (action === 'Escape') return;
    if (!countDigits && /^[1-9]$/.test(action)) {
      countDigits = action;
      pending = action;
      writeState('pending');
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (countDigits && action === '0') {
      countDigits = String(Math.min(MAX_COUNT, Number(countDigits + action)));
      pending = countDigits;
      writeState('pending');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (countDigits && !COUNTABLE_MOTIONS.has(action) && !['g', 'f', 'F', 't', 'T'].includes(action)) {
      clearParser();
      writeState('pending-clear');
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (['g', 'z', 'f', 'F', 't', 'T', 'm', "'", '`'].includes(action)) {
      startPrefix(action);
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    const hasCount = Boolean(countDigits);
    if (hasCount && COUNTABLE_MOTIONS.has(action)) clearParser();
    let handled = false;
    if (mode === 'visual' || mode === 'visual-line') {
      if (action === 'v' && mode === 'visual') {
        setMode('normal');
        writeState('normal');
        handled = true;
      } else if (action === 'V' && mode === 'visual-line') {
        setMode('normal');
        writeState('normal');
        handled = true;
      } else if (action === 'v' && mode === 'visual-line') {
        mode = 'visual';
        writeState('visual-enter');
        handled = true;
      } else if (action === 'V' && mode === 'visual') {
        mode = 'visual-line';
        writeState('visual-enter');
        handled = true;
      } else if (action === 'o') {
        const oldAnchor = visualAnchor;
        visualAnchor = cursorChar;
        cursorChar = oldAnchor;
        writeState('visual-swap');
        handled = true;
      } else if (action === 'y') {
        copyVisual();
        handled = true;
      } else if (action === 'Y') {
        copyVisual(true);
        handled = true;
      } else if (action === 's') {
        enterFlash();
        handled = true;
      } else if (action === '*' || action === '#') {
        handled = searchWord(action === '*' ? 1 : -1, count);
      } else if (action === 'n' || action === 'N') {
        handled = searchLast(action === 'n' ? 1 : -1, count);
      } else if (action === ';' || action === ',') {
        if (lastFind) {
          const direction = action === ';' ? lastFind.direction : -lastFind.direction;
          handled = executeCharFind(direction, lastFind.till, lastFind.character, count, false);
        }
      } else if (action === '/') {
        handled = false;
      } else {
        handled = normalMotion(action, count, hasCount);
      }
    } else if (action === 'v') {
      enterVisual(false);
      handled = true;
    } else if (action === 'V') {
      enterVisual(true);
      handled = true;
    } else if (action === 's' || action === '/') {
      enterFlash();
      handled = true;
    } else if (action === 'Y') {
      const line = cursorChar ? indexer.lines[cursorChar.lineIndex] : null;
      if (line?.chars.length) {
        const selection = root.Visual.selection(indexer, line.chars[0], line.chars[line.chars.length - 1], true);
        root.Visual.copy(selection.text, host.shadowRoot);
        showToast('Copied ' + selection.text.length + ' chars');
        writeState('visual-copy');
      }
      handled = true;
    } else if (action === '*' || action === '#') {
      handled = searchWord(action === '*' ? 1 : -1, count);
    } else if (action === 'n' || action === 'N') {
      handled = searchLast(action === 'n' ? 1 : -1, count);
    } else if (action === ';' || action === ',') {
      if (lastFind) {
        const direction = action === ';' ? lastFind.direction : -lastFind.direction;
        handled = executeCharFind(direction, lastFind.till, lastFind.character, count, false);
      }
    } else {
      handled = normalMotion(action, count, hasCount);
    }

    if (handled) {
      clearParser();
      event.preventDefault();
      event.stopPropagation();
    } else if (countDigits) {
      clearParser();
      writeState('pending-clear');
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function clickAtCursor() {
    const rect = cursorRect();
    const clientX = rect.left + rect.width / 2;
    const clientY = rect.top + rect.height / 2;
    const target = document.elementFromPoint(clientX, clientY);
    if (!target || target === host || host.contains(target) || target.getRootNode() === host.shadowRoot) return false;

    const eventInit = {
      view: window,
      bubbles: true,
      cancelable: true,
      composed: true,
      clientX,
      clientY,
      button: 0,
      detail: 1
    };
    dispatchingCursorClick = true;
    try {
      if (typeof window.PointerEvent === 'function') {
        target.dispatchEvent(new window.PointerEvent('pointerdown', {
          ...eventInit, buttons: 1, pointerId: 1, pointerType: 'mouse', isPrimary: true
        }));
      }
      target.dispatchEvent(new MouseEvent('mousedown', { ...eventInit, buttons: 1 }));
      if (typeof window.PointerEvent === 'function') {
        target.dispatchEvent(new window.PointerEvent('pointerup', {
          ...eventInit, buttons: 0, pointerId: 1, pointerType: 'mouse', isPrimary: true
        }));
      }
      target.dispatchEvent(new MouseEvent('mouseup', { ...eventInit, buttons: 0 }));
      target.dispatchEvent(new MouseEvent('click', { ...eventInit, buttons: 0 }));
    } finally {
      dispatchingCursorClick = false;
    }
    return true;
  }

  function onClick(event) {
    if (!enabled || helpOpen || dispatchingCursorClick || activatingLink || mode !== 'normal' ||
        isEditableTarget(event.target)) return;
    indexer.rebuild();
    const withinRadius = nearestOnScreen(event.clientX, event.clientY, 120, true);
    cursorChar = withinRadius || nearestOnScreen(event.clientX, event.clientY, Infinity, true);
    desiredX = null;
    if (cursorChar) {
      fallbackRect = cursorRect();
      writeState('click');
    }
  }

  window.addEventListener('keydown', onKeydown, true);
  window.addEventListener('click', onClick, true);
  window.addEventListener('click', scheduleModalCheck, true);
  window.addEventListener('message', event => {
    if (event.source !== window || event.data?.type !== 'vimflash:get-state') return;
    let state = lastState;
    try {
      state = JSON.parse(host.getAttribute('data-vimflash-state'));
    } catch (_) {
      // Keep the most recent valid in-memory snapshot.
    }
    window.postMessage({ type: 'vimflash:state', id: event.data.id, state }, '*');
  });

  function setEnabled(value) {
    const next = value !== false;
    if (enabled === next) return;
    enabled = next;
    showToast('LazyVim mode ' + (enabled ? 'ON' : 'OFF'), 2600);
    if (!enabled) {
      clearParser();
      closeJumpPanel();
      restoreLinkPlaceholders();
      if (helpOpen) {
        helpOpen = false;
        if (help) help.close();
      }
      clearFlashInput();
      setMode('normal');
      if (host.parentNode !== document.documentElement) document.documentElement.append(host);
      if (typeof indexer.setRoot === 'function' && modalElement) indexer.setRoot(document.body);
      modalElement = null;
      indexer.setEnabled(false);
      writeState('toggle');
    } else {
      indexer.setEnabled(true);
      indexer.rebuild();
      focusSink();
      writeState('toggle');
      scheduleModalCheck();
    }
  }

  if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage?.addListener) {
    chrome.runtime.onMessage.addListener(message => {
      if (message?.type !== 'vimflash:flash') return;
      startFlashFromShortcut();
    });
  }

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync?.get) {
      chrome.storage.sync.get({ enabled: true, hintSize: 16 }, result => {
        setEnabled(result?.enabled !== false);
        setHintSize(result?.hintSize);
      });
      chrome.storage.onChanged?.addListener((changes, area) => {
        if (area !== 'sync') return;
        if (changes.enabled) setEnabled(changes.enabled.newValue !== false);
        if (changes.hintSize) setHintSize(changes.hintSize.newValue);
      });
    }
  } catch (_) {
    // Manual injection in a plain page has no chrome API; defaults remain enabled at 16px.
  }

  requestAnimationFrame(render);
})(globalThis.VimFlash = globalThis.VimFlash || {});
