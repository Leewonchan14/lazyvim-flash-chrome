(function (root) {
  'use strict';

  const LABELS = 'asdfghjklqwertyuiopzxcvbnm';

  function asRect(rect) {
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

  function foldedText(text, caseSensitive) {
    const segments = root.Indexer.graphemes(text);
    let value = '';
    const starts = [];
    const ends = [];
    for (let i = 0; i < segments.length; i += 1) {
      const part = segments[i];
      const end = i + 1 < segments.length ? segments[i + 1].start : text.length;
      const folded = caseSensitive ? part.text : part.text.toLowerCase();
      value += folded;
      for (let j = 0; j < folded.length; j += 1) {
        starts.push(part.start);
        ends.push(end);
      }
    }
    return { value, starts, ends };
  }

  function inBounds(rect, bounds) {
    return rect.right >= bounds.left && rect.left <= bounds.right &&
      rect.bottom >= bounds.top && rect.top <= bounds.bottom;
  }

  function match(index, query, anchorAbs) {
    if (!query) return { matches: [], hints: [], matchCount: 0 };
    const caseSensitive = Array.from(query).some(character => character !== character.toLowerCase());
    const needle = caseSensitive ? query : query.toLowerCase();
    if (!needle) return { matches: [], hints: [], matchCount: 0 };
    const marginX = window.innerWidth * 0.05;
    const marginY = window.innerHeight * 0.05;
    const bounds = {
      left: -marginX,
      top: -marginY,
      right: window.innerWidth + marginX,
      bottom: window.innerHeight + marginY
    };
    const matches = [];

    const range = document.createRange();
    for (const info of index.nodes) {
      if (!info.node.isConnected || info.node.nodeValue.slice(0, info.endOffset) !== info.text) continue;
      const folded = foldedText(info.text, caseSensitive);
      let from = 0;
      while (from <= folded.value.length - needle.length) {
        const at = folded.value.indexOf(needle, from);
        if (at < 0) break;
        from = at + needle.length;
        const start = folded.starts[at];
        const end = folded.ends[at + needle.length - 1];
        if (start === undefined || end === undefined || end <= start) continue;
        const character = index.charAtOffset(info.node, start);
        if (!character) continue;
        const target = index.getRangeRect(info.node, character.start, character.end);
        if (!target || !inBounds(target, bounds)) continue;

        let rects = [];
        try {
          range.setStart(info.node, start);
          range.setEnd(info.node, end);
          rects = Array.from(range.getClientRects(), asRect).filter(rect => inBounds(rect, bounds));
        } catch (_) {
          continue;
        }
        if (!rects.length) continue;
        matches.push({
          char: character,
          text: info.text.slice(start, end),
          targetRect: asRect(target),
          rects,
          distance: Math.abs(character.absIndex - anchorAbs)
        });
      }
    }

    const nearest = matches.slice().sort((a, b) => a.distance - b.distance ||
      a.char.absIndex - b.char.absIndex).slice(0, LABELS.length);
    const hints = nearest.map((item, position) => {
      const width = 16;
      const height = 16;
      const left = Math.max(0, Math.min(window.innerWidth - width, item.targetRect.left - width - 2));
      const top = Math.max(0, Math.min(window.innerHeight - height, item.targetRect.top - height - 2));
      return {
        label: LABELS[position],
        text: item.text,
        targetRect: item.targetRect,
        labelRect: { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height },
        match: item
      };
    });

    return { matches, hints, matchCount: matches.length };
  }

  root.Flash = { LABELS, match };
})(globalThis.VimFlash = globalThis.VimFlash || {});
