(function (root) {
  'use strict';

  const LABELS = 'asdfghjklqwertyuiopzxcvbnm';
  const UPPERCASE_LABELS = LABELS.toUpperCase();
  const WORD_CHARACTER = /[\p{L}\p{N}_]/u;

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

  function foldLatin(text) {
    let folded = '';
    for (const character of text) {
      folded += /\p{Script=Latin}/u.test(character) ? character.toLowerCase() : character;
    }
    return folded;
  }

  function foldedText(text, caseSensitive) {
    const segments = root.Indexer.graphemes(text);
    let value = '';
    const starts = [];
    const ends = [];
    for (let i = 0; i < segments.length; i += 1) {
      const part = segments[i];
      const end = i + 1 < segments.length ? segments[i + 1].start : text.length;
      const folded = caseSensitive ? part.text : foldLatin(part.text);
      value += folded;
      for (let j = 0; j < folded.length; j += 1) {
        starts.push(part.start);
        ends.push(end);
      }
    }
    return { value, starts, ends, segments };
  }

  function segmentIndexAt(segments, start) {
    let low = 0;
    let high = segments.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (segments[middle].start < start) low = middle + 1;
      else high = middle;
    }
    return low < segments.length && segments[low].start === start ? low : -1;
  }

  function inBounds(rect, bounds) {
    return rect.right >= bounds.left && rect.left <= bounds.right &&
      rect.bottom >= bounds.top && rect.top <= bounds.bottom;
  }

  function anchorFor(index, info, segments, start, fallbackChar) {
    let anchorPosition = segmentIndexAt(segments, start);
    if (anchorPosition < 0) return null;
    if (WORD_CHARACTER.test(segments[anchorPosition].text)) {
      while (anchorPosition > 0 && WORD_CHARACTER.test(segments[anchorPosition - 1].text)) {
        anchorPosition -= 1;
      }
    }
    const anchorSegment = segments[anchorPosition];
    const anchorEnd = segments[anchorPosition + 1]?.start ?? info.text.length;
    const anchorRect = index.getRangeRect(info.node, anchorSegment.start, anchorEnd);
    if (!anchorRect) return null;
    const indexedAnchor = index.charAtOffset(info.node, anchorSegment.start);
    const anchorChar = indexedAnchor?.start === anchorSegment.start ? indexedAnchor : {
      ...fallbackChar,
      start: anchorSegment.start,
      end: anchorEnd,
      text: anchorSegment.text,
      rect: anchorRect
    };
    return { anchorSegment, anchorRect, anchorChar };
  }

  function addHintCandidate(byNode, list, info, item, anchorSegment) {
    let nodeAnchors = byNode.get(info.node);
    if (!nodeAnchors) {
      nodeAnchors = new Map();
      byNode.set(info.node, nodeAnchors);
    }
    const position = nodeAnchors.get(anchorSegment.start);
    if (position === undefined) {
      nodeAnchors.set(anchorSegment.start, list.length);
      list.push(item);
    } else if (item.distance < list[position].distance) {
      list[position] = item;
    }
  }

  function match(index, query, anchorAbs, includeOffscreen = false) {
    if (!query) return { matches: [], hints: [], matchCount: 0 };
    const caseSensitive = Array.from(query).some(character => character !== foldLatin(character));
    const needle = caseSensitive ? query : foldLatin(query);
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
    const continuations = new Set();
    const hintCandidates = [];
    const hintCandidatesByNode = new Map();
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
        const matchTarget = index.getRangeRect(info.node, character.start, character.end);
        if (!matchTarget || (!includeOffscreen && !inBounds(matchTarget, bounds))) continue;

        let rects = [];
        try {
          range.setStart(info.node, start);
          range.setEnd(info.node, end);
          rects = Array.from(range.getClientRects(), asRect)
            .filter(rect => includeOffscreen || inBounds(rect, bounds));
        } catch (_) {
          continue;
        }
        if (!rects.length) continue;

        const anchor = anchorFor(index, info, folded.segments, start, character);
        if (!anchor) continue;

        const continuation = info.text[end];
        if (continuation !== undefined) {
          continuations.add(caseSensitive ? continuation : foldLatin(continuation));
        }
        const item = {
          char: character,
          anchorChar: anchor.anchorChar,
          anchorDistance: Math.abs(anchor.anchorChar.absIndex - anchorAbs),
          text: info.text.slice(start, end),
          targetRect: asRect(anchor.anchorRect),
          rects,
          distance: Math.abs(character.absIndex - anchorAbs)
        };
        matches.push(item);
        addHintCandidate(hintCandidatesByNode, hintCandidates, info, item, anchor.anchorSegment);
      }
    }

    const hangul = root.Hangul;
    const wantHangul = hangul && (hangul.hasHangul(query) || (!caseSensitive && !matches.length));
    if (wantHangul) {
      const seenStarts = new Set(matches.map(item => item.char.absIndex));
      for (const info of index.nodes) {
        if (!info.node.isConnected || info.node.nodeValue.slice(0, info.endOffset) !== info.text) continue;
        if (!hangul.hasHangul(info.text)) continue;
        const jamoHits = hangul.jamoMatches(info.text, query);
        const chosungHits = hangul.chosungMatches(info.text, query);
        if (!jamoHits.length && !chosungHits.length) continue;
        const segments = root.Indexer.graphemes(info.text);
        for (const hits of [jamoHits, chosungHits]) {
          for (const hit of hits) {
            const character = index.charAtOffset(info.node, hit.start);
            if (!character || character.start !== hit.start) continue;
            const matchTarget = index.getRangeRect(info.node, character.start, character.end);
            if (!matchTarget || (!includeOffscreen && !inBounds(matchTarget, bounds))) continue;
            if (hit.nextKey !== undefined) {
              continuations.add(caseSensitive ? hit.nextKey : foldLatin(hit.nextKey));
            }
            if (seenStarts.has(character.absIndex)) continue;

            let rects = [];
            try {
              range.setStart(info.node, hit.start);
              range.setEnd(info.node, hit.end);
              rects = Array.from(range.getClientRects(), asRect)
                .filter(rect => includeOffscreen || inBounds(rect, bounds));
            } catch (_) {
              continue;
            }
            if (!rects.length) continue;

            const anchor = anchorFor(index, info, segments, hit.start, character);
            if (!anchor) continue;
            seenStarts.add(character.absIndex);
            const item = {
              char: character,
              anchorChar: anchor.anchorChar,
              anchorDistance: Math.abs(anchor.anchorChar.absIndex - anchorAbs),
              text: info.text.slice(hit.start, hit.end),
              targetRect: asRect(anchor.anchorRect),
              rects,
              distance: Math.abs(character.absIndex - anchorAbs)
            };
            matches.push(item);
            addHintCandidate(hintCandidatesByNode, hintCandidates, info, item, anchor.anchorSegment);
          }
        }
      }
    }

    let allowedLabels = '';
    const candidates = LABELS + UPPERCASE_LABELS;
    for (const label of candidates) {
      const excluded = caseSensitive
        ? continuations.has(label)
        : continuations.has(foldLatin(label));
      if (!excluded) allowedLabels += label;
    }
    if (!allowedLabels) allowedLabels = candidates;

    const nearest = hintCandidates.slice().sort((a, b) => a.distance - b.distance ||
      a.char.absIndex - b.char.absIndex).slice(0, allowedLabels.length);
    const hints = nearest.map((item, position) => {
      const width = 16;
      const height = 16;
      const left = Math.max(0, Math.min(window.innerWidth - width,
        item.targetRect.left + item.targetRect.width / 2 - width / 2));
      const top = Math.max(0, Math.min(window.innerHeight - height,
        item.targetRect.top + item.targetRect.height / 2 - height / 2));
      return {
        label: allowedLabels[position],
        text: item.text,
        targetRect: item.targetRect,
        labelRect: { x: left, y: top, left, top, right: left + width, bottom: top + height, width, height },
        distance: item.distance,
        absIndex: item.char.absIndex,
        match: { ...item, char: item.anchorChar }
      };
    });

    return { matches, hints, matchCount: matches.length };
  }

  root.Flash = { LABELS, match };
})(globalThis.VimFlash = globalThis.VimFlash || {});
