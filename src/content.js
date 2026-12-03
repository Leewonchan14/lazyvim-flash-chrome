(function (root) {
  'use strict';

  const HOST_ID = 'lazyvim-flash-host';
  const VERSION = '0.1.0';
  const CODE_ACTIONS = Object.freeze({
    KeyH: 'h', KeyJ: 'j', KeyK: 'k', KeyL: 'l',
    KeyW: 'w', KeyB: 'b', KeyM: 'M', KeyV: 'v', KeyS: 's',
    Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4',
    Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9'
  });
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
  document.documentElement.append(host);

  let enabled = true;
  let mode = 'normal';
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
  let toastText = '';
  let toastTimer = 0;
  let lastState = null;
  let renderCache = {
    selectionRects: [],
    matchRects: [],
    hints: [],
    flashQuery: '',
    matchCount: 0
  };

  const indexer = new root.Indexer();

  function editableElement(element) {
    if (!(element instanceof Element)) return false;
    if (element.matches('input, textarea, select')) return true;
    return element.isContentEditable === true;
  }

  function isEditable() {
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

  function getVisualSelection() {
    return mode === 'visual' ? root.Visual.selection(indexer, visualAnchor, cursorChar) : null;
  }

  function refreshFlash() {
    if (!flash) return;
    flash.results = root.Flash.match(indexer, flash.query, flash.anchor?.absIndex ?? cursorChar?.absIndex ?? 0);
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
      }
    })) : null;
    const matchRects = [];
    if (flash) {
      for (const item of flash.results.matches) {
        for (const itemRect of item.rects) matchRects.push(itemRect);
      }
    }
    renderCache = {
      selectionRects: selection?.rects || [],
      matchRects,
      hints: flash?.results.hints || [],
      flashQuery: flash?.query || '',
      matchCount: flash?.results.matchCount || 0
    };

    return {
      version: VERSION,
      enabled,
      mode,
      lastAction,
      index: { lines: indexer.lines.length, chars: indexer.chars.length, viewportOnly: true },
      cursor: {
        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
        char: cursorChar?.text ?? '',
        lineIndex: cursorChar?.lineIndex ?? -1,
        charIndex: cursorChar?.charIndex ?? -1,
        absIndex: cursorChar?.absIndex ?? -1,
        text: line?.text ?? ''
      },
      flash: flash ? {
        query: flash.query,
        matchCount: flash.results.matchCount,
        hints
      } : null,
      visual: selection ? {
        anchorAbs: visualAnchor?.absIndex ?? -1,
        span: selection.span,
        selectedText: selectedText.length <= 2000 ? selectedText : selectedText.slice(0, 2000),
        selectedTextLength: selectedText.length,
        selectedTextTruncated: selectedText.length > 2000
      } : null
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
      cursorRect: cursorRect(),
      editable: isEditable(),
      selectionRects: renderCache.selectionRects,
      matchRects: renderCache.matchRects,
      hints: renderCache.hints,
      flashQuery: renderCache.flashQuery,
      matchCount: renderCache.matchCount,
      toastText
    });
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
      cursorRect: cursorRect(),
      editable: isEditable()
    });
    requestAnimationFrame(render);
  }

  function nearestOnScreen(x, y, maxDistance = Infinity, live = false) {
    return root.Cursor.nearest(indexer, x, y, maxDistance, true, live);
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

    visualAnchor = root.Cursor.find(indexer, oldAnchorKey) || (mode === 'visual' ? cursorChar : null);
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

  indexer.start(onIndexRebuild);
  indexer.rebuild();
  if (!cursorChar) cursorChar = root.Cursor.firstVisible(indexer);
  writeState('init');

  function setMode(nextMode) {
    mode = nextMode;
    if (nextMode === 'normal') {
      visualAnchor = null;
      flash = null;
      desiredX = null;
    }
  }

  function scrollInstant(left, top) {
    try {
      window.scrollBy({ left, top, behavior: 'instant' });
    } catch (_) {
      window.scrollBy(left, top);
    }
  }

  function ensureVisible() {
    if (!cursorChar) return;
    const rect = root.Cursor.rectForChar(cursorChar);
    if (!rect) return;
    let left = 0;
    let top = 0;
    if (rect.left < 0) left = rect.left;
    else if (rect.right > window.innerWidth) left = rect.right - window.innerWidth;
    if (rect.top < 0) top = rect.top;
    else if (rect.bottom > window.innerHeight) top = rect.bottom - window.innerHeight;
    if (left || top) {
      const key = root.Cursor.keyFor(cursorChar);
      scrollInstant(left, top);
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

  function isWord(character) {
    return Boolean(character && /[\p{L}\p{N}_]/u.test(character.text));
  }

  function isWordStart(position) {
    const current = indexer.chars[position];
    if (!isWord(current)) return false;
    const previous = indexer.chars[position - 1];
    return !previous || previous.lineIndex !== current.lineIndex || !isWord(previous);
  }

  function moveWordForward() {
    if (!cursorChar) return null;
    for (let i = cursorChar.absIndex + 1; i < indexer.chars.length; i += 1) {
      if (isWordStart(i)) return indexer.chars[i];
    }
    return null;
  }

  function moveWordBackward() {
    if (!cursorChar) return null;
    let i = cursorChar.absIndex;
    if (isWordStart(i)) i -= 1;
    for (; i >= 0; i -= 1) {
      if (isWordStart(i)) return indexer.chars[i];
    }
    return null;
  }

  function moveVertical(direction) {
    if (!cursorChar) return null;
    if (desiredX === null) {
      const rect = root.Cursor.rectForChar(cursorChar);
      desiredX = rect ? rect.left + rect.width / 2 : 0;
    }
    const currentLine = indexer.lines[cursorChar.lineIndex];
    if (!currentLine) return null;

    let bestLine = null;
    let bestScore = Infinity;
    let bestVerticalGap = Infinity;
    let bestHorizontalOverlap = -Infinity;
    for (const line of indexer.lines) {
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

  function lineEdge(last) {
    if (!cursorChar) return null;
    const line = indexer.lines[cursorChar.lineIndex];
    if (!line || !line.chars.length) return null;
    return line.chars[last ? line.chars.length - 1 : 0];
  }

  function moveToViewportCenter() {
    return nearestOnScreen(window.innerWidth / 2, window.innerHeight / 2, Infinity, true);
  }

  function normalMotion(action) {
    if (!cursorChar) return false;
    let next = null;
    switch (action) {
      case 'h': next = indexer.chars[cursorChar.absIndex - 1] || null; break;
      case 'l': next = indexer.chars[cursorChar.absIndex + 1] || null; break;
      case 'j': next = moveVertical(1); break;
      case 'k': next = moveVertical(-1); break;
      case 'w': next = moveWordForward(); break;
      case 'b': next = moveWordBackward(); break;
      case '0': next = lineEdge(false); break;
      case '$': next = lineEdge(true); break;
      case 'M': next = moveToViewportCenter(); break;
      default: return false;
    }
    if (next) setCursor(next, action !== 'j' && action !== 'k');
    writeState('move');
    return true;
  }

  function scrollHalfPage(direction) {
    const before = cursorRect();
    const point = { x: before.left + before.width / 2, y: before.top + before.height / 2 };
    scrollInstant(0, direction * window.innerHeight / 2);
    indexer.rebuild();
    cursorChar = nearestOnScreen(point.x, point.y, 200) || nearestOnScreen(point.x, point.y) || cursorChar;
    desiredX = null;
    ensureVisible();
    writeState('scroll');
  }

  function exitToNormal(action) {
    setMode('normal');
    writeState(action || 'normal');
  }

  function enterVisual() {
    if (!cursorChar) return;
    visualAnchor = cursorChar;
    setMode('visual');
    writeState('visual-enter');
  }

  function enterFlash() {
    if (!cursorChar) return;
    flash = { query: '', anchor: cursorChar, results: { matches: [], hints: [], matchCount: 0 } };
    setMode('flash');
    refreshFlash();
    writeState('flash-enter');
  }

  function showToast(message) {
    toastText = message;
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastText = '';
      renderer.setToast('');
    }, 1200);
  }

  function copyVisual() {
    const selected = getVisualSelection();
    const text = selected?.text || '';
    root.Visual.copy(text, host.shadowRoot);
    setMode('normal');
    showToast('Copied ' + text.length + ' chars');
    writeState('visual-copy');
  }

  function flashKey(event) {
    const key = event.key;
    if (key === 'Escape') {
      exitToNormal('flash-exit');
    } else if (key === 'Backspace') {
      flash.query = flash.query.slice(0, -1);
      refreshFlash();
      writeState('flash-type');
    } else if (key === 'Enter') {
      const nearest = flash.results.matches.slice().sort((a, b) => a.distance - b.distance ||
        a.char.absIndex - b.char.absIndex)[0];
      if (nearest) jumpTo(nearest.char);
      else writeState('flash-enter');
    } else if (key?.length === 1 && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const label = flash.results.hints.find(item => item.label === key);
      const withKey = flash.query.length < 40
        ? root.Flash.match(indexer, flash.query + key, flash.anchor?.absIndex ?? cursorChar?.absIndex ?? 0)
        : { matchCount: 0 };
      if (label && withKey.matchCount === 0) {
        jumpTo(label.match.char);
      } else {
        if (flash.query.length < 40) flash.query += key;
        refreshFlash();
        writeState('flash-type');
      }
    } else {
      writeState('flash-type');
    }
    return true;
  }

  function jumpTo(character) {
    cursorChar = character;
    setMode('normal');
    ensureVisible();
    writeState('flash-jump');
  }

  function keyAction(event) {
    if (event.key === 'Escape' || event.code === 'Escape') return 'Escape';
    if (event.key === '$') return '$';
    if (Object.prototype.hasOwnProperty.call(CODE_ACTIONS, event.code)) {
      return CODE_ACTIONS[event.code];
    }
    const key = typeof event.key === 'string' ? event.key : '';
    const lowered = key.length === 1 ? key.toLowerCase() : key;
    return lowered === 'm' ? 'M' : lowered;
  }

  function onKeydown(event) {
    if (!enabled || event.defaultPrevented || isEditable() || event.altKey || event.metaKey) return;
    if (mode === 'flash') {
      if (flashKey(event)) {
        event.preventDefault();
        event.stopPropagation();
      }
      return;
    }

    const action = keyAction(event);
    let handled = false;
    if (mode === 'visual') {
      if (action === 'Escape') {
        exitToNormal('normal');
        handled = true;
      } else if (event.ctrlKey) {
        if (action === 'd' || action === 'u') {
          scrollHalfPage(action === 'd' ? 1 : -1);
          handled = true;
        } else {
          return;
        }
      } else if (action === 'v') {
        exitToNormal('normal');
        handled = true;
      } else if (action === 'y') {
        copyVisual();
        handled = true;
      } else if (action !== 's') {
        handled = normalMotion(action);
      }
    } else if (action === 'Escape') {
      exitToNormal('normal');
      handled = true;
    } else if (event.ctrlKey && (action === 'd' || action === 'u')) {
      scrollHalfPage(action === 'd' ? 1 : -1);
      handled = true;
    } else if (event.ctrlKey) {
      return;
    } else if (action === 'v') {
      enterVisual();
      handled = true;
    } else if (action === 's') {
      enterFlash();
      handled = true;
    } else {
      handled = normalMotion(action);
    }

    if (handled) {
      event.preventDefault();
      event.stopPropagation();
    }
  }

  function onClick(event) {
    if (!enabled || mode !== 'normal' || isEditableTarget(event.target)) return;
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
    if (!enabled) {
      setMode('normal');
      indexer.setEnabled(false);
      writeState('toggle');
    } else {
      indexer.setEnabled(true);
      indexer.rebuild();
      writeState('toggle');
    }
  }

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.sync?.get) {
      chrome.storage.sync.get({ enabled: true }, result => {
        setEnabled(result?.enabled !== false);
      });
      chrome.storage.onChanged?.addListener((changes, area) => {
        if (area === 'sync' && changes.enabled) setEnabled(changes.enabled.newValue !== false);
      });
    }
  } catch (_) {
    // Manual injection in a plain page has no chrome API; default remains enabled.
  }

  requestAnimationFrame(render);
})(globalThis.VimFlash = globalThis.VimFlash || {});
