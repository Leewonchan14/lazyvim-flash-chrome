(function (root) {
  'use strict';
  const cursorRange = document.createRange();

  function rectForChar(character) {
    if (!character) return null;
    try {
      if (!character.node.isConnected) return character.rect;
      const range = cursorRange;
      range.setStart(character.node, character.start);
      range.setEnd(character.node, character.end);
      const rect = range.getBoundingClientRect();
      if (Number.isFinite(rect.left) && Number.isFinite(rect.top) &&
          Number.isFinite(rect.width) && Number.isFinite(rect.height) &&
          (rect.width > 0 || rect.height > 0)) {
        return {
          x: rect.x,
          y: rect.y,
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height
        };
      }
    } catch (_) {
      // Detached or concurrently-mutated text nodes fall back to their last indexed rect.
    }
    return character.rect;
  }

  function distanceToRect(x, y, rect) {
    const dx = x < rect.left ? rect.left - x : x > rect.right ? x - rect.right : 0;
    const dy = y < rect.top ? rect.top - y : y > rect.bottom ? y - rect.bottom : 0;
    return Math.hypot(dx, dy);
  }

  function nearest(index, x, y, maxDistance = Infinity, visibleOnly = false, live = false) {
    let best = null;
    let bestDistance = maxDistance;
    const width = window.innerWidth;
    const height = window.innerHeight;
    for (const character of index.chars) {
      const rect = live ? rectForChar(character) : character.rect;
      if (!rect) continue;
      if (visibleOnly && (rect.right < 0 || rect.left > width || rect.bottom < 0 || rect.top > height)) continue;
      const distance = distanceToRect(x, y, rect);
      if (distance <= bestDistance) {
        bestDistance = distance;
        best = character;
      }
    }
    return best;
  }

  function find(index, key) {
    if (!key) return null;
    for (const character of index.chars) {
      if (character.node === key.node && character.start === key.start) return character;
    }
    return null;
  }

  function keyFor(character) {
    return character ? { node: character.node, start: character.start } : null;
  }

  function firstVisible(index) {
    const height = window.innerHeight;
    for (const line of index.lines) {
      const inViewport = line.chars.some(character =>
        character.rect.bottom >= 0 && character.rect.top <= height);
      if (inViewport) return line.chars[0] || null;
    }
    return null;
  }

  root.Cursor = {
    rectForChar,
    nearest,
    find,
    keyFor,
    firstVisible
  };
})(globalThis.VimFlash = globalThis.VimFlash || {});
