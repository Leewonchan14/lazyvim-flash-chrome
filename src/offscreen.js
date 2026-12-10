(function (root) {
  'use strict';

  const HOST_ID = 'lazyvim-flash-host';
  const SKIP_SELECTOR =
    'script,style,noscript,textarea,input,select,option,template,#' + HOST_ID;
  const MAX_NODES = 5000;
  const MAX_CHARS = 100000;
  const VIEWPORT_MARGIN = 8;
  const LATIN = /\p{Script=Latin}/u;

  function hasUpperLatin(text) {
    for (const character of text) {
      if (LATIN.test(character) && character !== character.toLowerCase()) return true;
    }
    return false;
  }

  function foldLatin(text) {
    let folded = '';
    for (const character of text) {
      folded += LATIN.test(character) ? character.toLowerCase() : character;
    }
    return folded;
  }

  // Folds text while remembering, for every folded code unit, the source
  // offsets of the grapheme it came from. Case mapping may change length.
  function foldedText(text) {
    let value = '';
    const starts = [];
    const ends = [];
    let offset = 0;
    for (const character of text) {
      const start = offset;
      offset += character.length;
      const folded = foldLatin(character);
      value += folded;
      for (let i = 0; i < folded.length; i += 1) {
        starts.push(start);
        ends.push(offset);
      }
    }
    return { value, starts, ends };
  }

  function visibleElement(element, cache) {
    let visible = cache.get(element);
    if (visible !== undefined) return visible;
    let boxless = false;
    try {
      if (typeof element.checkVisibility === 'function') {
        boxless = element.checkVisibility({
          checkOpacity: true,
          checkVisibilityCSS: true,
          contentVisibilityAuto: true
        }) === false;
      } else {
        const style = getComputedStyle(element);
        boxless = style.display === 'none' || style.visibility === 'hidden';
      }
      if (!boxless) {
        const rect = element.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) boxless = true;
      }
      // display:contents boxes have no rect but still render their text.
      visible = boxless ? getComputedStyle(element).display === 'contents' : true;
    } catch (_) {
      visible = false;
    }
    cache.set(element, visible);
    return visible;
  }

  function rangeRect(range, node, start, end) {
    try {
      if (!node.isConnected) return null;
      range.setStart(node, start);
      range.setEnd(node, end);
      const rect = range.getBoundingClientRect();
      if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top) ||
          !Number.isFinite(rect.width) || !Number.isFinite(rect.height)) return null;
      if (rect.width <= 0 && rect.height <= 0) return null;
      return rect;
    } catch (_) {
      return null;
    }
  }

  function inViewport(rect) {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    return rect.right >= -VIEWPORT_MARGIN && rect.left <= width + VIEWPORT_MARGIN &&
      rect.bottom >= -VIEWPORT_MARGIN && rect.top <= height + VIEWPORT_MARGIN;
  }

  function anchorCenter(anchorRect) {
    if (anchorRect && Number.isFinite(anchorRect.left) && Number.isFinite(anchorRect.top)) {
      return {
        x: anchorRect.left + (Number.isFinite(anchorRect.width) ? anchorRect.width : 0) / 2,
        y: anchorRect.top + (Number.isFinite(anchorRect.height) ? anchorRect.height : 0) / 2
      };
    }
    return { x: window.innerWidth / 2, y: window.innerHeight / 2 };
  }

  function findNearest(rootElement, query, anchorRect) {
    if (!rootElement || typeof query !== 'string' || !query) return null;
    const caseSensitive = hasUpperLatin(query);
    const needle = caseSensitive ? query : foldLatin(query);
    if (!needle) return null;
    const hangul = root.Hangul;
    const hangulQuery = Boolean(hangul && hangul.hasHangul(query));
    const wantHangul = Boolean(hangul && !caseSensitive);
    const anchor = anchorCenter(anchorRect);
    const visibility = new Map();
    const range = document.createRange();
    let bestLiteral = null;
    let literalDistance = Infinity;
    let bestExtra = null;
    let extraDistance = Infinity;
    let walked = 0;
    let measured = 0;

    let walker;
    try {
      walker = document.createTreeWalker(rootElement, NodeFilter.SHOW_TEXT);
    } catch (_) {
      return null;
    }

    let node = walker.nextNode();
    while (node) {
      if (walked >= MAX_NODES || measured >= MAX_CHARS) break;
      const text = node.nodeValue;
      const element = node.parentElement;
      if (text && element) {
        if (!element.closest(SKIP_SELECTOR) && visibleElement(element, visibility)) {
          walked += 1;
          if (measured + text.length > MAX_CHARS) break;
          measured += text.length;
          const haystack = caseSensitive ? { value: text } : foldedText(text);
          const literalStarts = new Set();
          let from = 0;
          for (;;) {
            const index = haystack.value.indexOf(needle, from);
            if (index < 0) break;
            from = index + 1;
            const start = caseSensitive ? index : haystack.starts[index];
            const end = caseSensitive
              ? index + query.length
              : haystack.ends[index + needle.length - 1];
            literalStarts.add(start);
            const rect = rangeRect(range, node, start, end);
            if (rect && !inViewport(rect)) {
              const dx = rect.left + rect.width / 2 - anchor.x;
              const dy = rect.top + rect.height / 2 - anchor.y;
              const distance = dx * dx + dy * dy;
              if (distance < literalDistance) {
                literalDistance = distance;
                bestLiteral = { node, start, end, rect, element };
              }
            }
          }
          if (wantHangul && hangul.hasHangul(text)) {
            const jamoHits = hangul.jamoMatches(text, query);
            const chosungHits = hangul.chosungMatches(text, query);
            for (const hits of [jamoHits, chosungHits]) {
              for (const hit of hits) {
                if (literalStarts.has(hit.start)) continue;
                const rect = rangeRect(range, node, hit.start, hit.end);
                if (!rect || inViewport(rect)) continue;
                const dx = rect.left + rect.width / 2 - anchor.x;
                const dy = rect.top + rect.height / 2 - anchor.y;
                const distance = dx * dx + dy * dy;
                if (distance < extraDistance) {
                  extraDistance = distance;
                  bestExtra = { node, start: hit.start, end: hit.end, rect, element };
                }
              }
            }
          }
        }
      }
      node = walker.nextNode();
    }
    if (bestExtra && !bestLiteral) return bestExtra;
    if (bestExtra && hangulQuery && extraDistance < literalDistance) return bestExtra;
    return bestLiteral;
  }

  root.Offscreen = { findNearest };
})(globalThis.VimFlash = globalThis.VimFlash || {});
