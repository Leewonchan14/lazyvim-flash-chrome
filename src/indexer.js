(function (root) {
  'use strict';

  const HOST_ID = 'lazyvim-flash-host';
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE'
  ]);
  const MAX_CHARS = 20000;
  const C0_CONTROL = /[\u0000-\u001F\u007F]/;
  const MIN_REBUILD_DELAY = 120;
  const MAX_REBUILD_DELAY = 3000;
  const SEARCH_PADDING = 1;
  const SMALL_NODE_GRAPHEMES = 16;

  let sharedSegmenter = null;

  function graphemes(text, limit = Infinity) {
    const result = [];
    if (typeof Intl.Segmenter === 'function') {
      sharedSegmenter ||= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
      for (const item of sharedSegmenter.segment(text)) {
        result.push({ text: item.segment, start: item.index });
        if (result.length >= limit) break;
      }
      return result;
    }
    let offset = 0;
    for (const character of text) {
      result.push({ text: character, start: offset });
      if (result.length >= limit) break;
      offset += character.length;
    }
    return result;
  }

  function intersects(rect, bounds) {
    return rect.right >= bounds.left && rect.left <= bounds.right &&
      rect.bottom >= bounds.top && rect.top <= bounds.bottom;
  }

  function viewportBounds(marginX, marginY) {
    const width = Math.max(1, window.innerWidth);
    const height = Math.max(1, window.innerHeight);
    return {
      left: -width * marginX,
      top: -height * marginY,
      right: width * (1 + marginX),
      bottom: height * (1 + marginY)
    };
  }

  function displaysAsContents(element) {
    try {
      return getComputedStyle(element).display === 'contents';
    } catch (_) {
      return false;
    }
  }

  function isVisibleElement(element, bounds) {
    if (!(element instanceof Element)) return true;
    if (element.id === HOST_ID || element.closest('#' + HOST_ID)) return false;
    if (SKIP_TAGS.has(element.tagName)) return false;
    let boxless = false;
    try {
      if (typeof element.checkVisibility === 'function' &&
          element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) === false) {
        boxless = true;
      }
    } catch (_) {
      // Older engines may reject the optional visibility flags.
    }
    const rect = element.getBoundingClientRect();
    if (element !== document.body && element !== document.documentElement &&
        (rect.width <= 0 || rect.height <= 0)) boxless = true;
    if (boxless) {
      // display: contents wrappers have no box of their own, but their children
      // do; accept them so the walker can still reach the text inside.
      return displaysAsContents(element);
    }
    return intersects(rect, bounds);
  }

  function rangeRectWith(range, node, start, end) {
    try {
      if (!node.isConnected) return null;
      range.setStart(node, start);
      range.setEnd(node, end);
      const rect = range.getBoundingClientRect();
      if (!Number.isFinite(rect.left) || !Number.isFinite(rect.top) ||
          !Number.isFinite(rect.width) || !Number.isFinite(rect.height) ||
          (rect.width <= 0 && rect.height <= 0)) return null;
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
    } catch (_) {
      return null;
    }
  }


  function translateRect(rect, dx, dy) {
    return {
      x: rect.x + dx,
      y: rect.y + dy,
      left: rect.left + dx,
      top: rect.top + dy,
      right: rect.right + dx,
      bottom: rect.bottom + dy,
      width: rect.width,
      height: rect.height
    };
  }

  function translateBounds(bounds, dx, dy) {
    return {
      left: bounds.left + dx,
      top: bounds.top + dy,
      right: bounds.right + dx,
      bottom: bounds.bottom + dy
    };
  }

  function sameDocBox(a, b) {
    return Boolean(a && b) &&
      Math.abs(a.left - b.left) < 0.01 &&
      Math.abs(a.top - b.top) < 0.01 &&
      Math.abs(a.right - b.right) < 0.01 &&
      Math.abs(a.bottom - b.bottom) < 0.01;
  }

  function graphemeParts(text) {
    const parts = graphemes(text);
    for (let i = 0; i < parts.length; i += 1) {
      parts[i].end = i + 1 < parts.length ? parts[i + 1].start : text.length;
    }
    return parts;
  }

  function nowMs() {
    return typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now() : Date.now();
  }

  function lineHeightFor(node, cache) {
    const element = node.parentElement;
    if (!element) return 16;
    let height = cache.get(element);
    if (height !== undefined) return height;
    try {
      const style = getComputedStyle(element);
      const parsed = Number.parseFloat(style.lineHeight);
      const fontSize = Number.parseFloat(style.fontSize) || 16;
      height = Number.isFinite(parsed) ? parsed : fontSize * 1.2;
    } catch (_) {
      height = 16;
    }
    cache.set(element, height);
    return height;
  }
  const BLOCK_DISPLAYS = new Set(['block', 'flex', 'grid', 'list-item', 'table']);
  const CLIP_OVERFLOW = new Set(['auto', 'scroll', 'hidden', 'clip']);

  function clipsOverflow(element, cache) {
    let value = cache.get(element);
    if (value === undefined) {
      try {
        const style = getComputedStyle(element);
        value = CLIP_OVERFLOW.has(style.overflowX) || CLIP_OVERFLOW.has(style.overflowY);
      } catch (_) {
        value = false;
      }
      cache.set(element, value);
    }
    return value;
  }

  function blockKeyFor(node, cache) {
    let element = node.parentElement;
    while (element && element !== document.body) {
      let display = cache.get(element);
      if (display === undefined) {
        try {
          display = getComputedStyle(element).display;
        } catch (_) {
          display = '';
        }
        cache.set(element, display);
      }
      if (BLOCK_DISPLAYS.has(display)) return element;
      element = element.parentElement;
    }
    return document.body;
  }

  class TextIndexer {
    constructor(onRebuild) {
      this.lines = [];
      this.chars = [];
      this.nodes = [];
      this.nodeLookup = new WeakMap();
      this.range = null;
      this.onRebuild = onRebuild || null;
      this.enabled = true;
      this.root = null;
      this.timer = 0;
      this.frame = 0;
      this.observer = null;
      this.charCache = new WeakMap();
      this.pending = false;
      this.lastRebuildMs = 0;
      this.lastRebuildEnd = 0;
      this.onScroll = () => this.schedule();
      this.onResize = () => this.schedule();
      this.onVisibility = () => {
        if (document.hidden) {
          if (this.timer) {
            clearTimeout(this.timer);
            this.timer = 0;
          }
          if (this.frame) {
            cancelAnimationFrame(this.frame);
            this.frame = 0;
          }
          return;
        }
        if (this.pending) this.schedule();
      };
    }

    observeRoot() {
      if (typeof MutationObserver !== 'function') return;
      if (!this.observer) this.observer = new MutationObserver(() => this.schedule());
      this.observer.disconnect();
      const target = this.root || document.body;
      if (target) {
        this.observer.observe(target, { childList: true, characterData: true, subtree: true });
      }
    }

    setRoot(element) {
      this.root = element && element.nodeType === Node.ELEMENT_NODE ? element : document.body;
      this.observeRoot();
      this.rebuild();
    }

    start(onRebuild) {
      if (onRebuild) this.onRebuild = onRebuild;
      window.addEventListener('scroll', this.onScroll, { capture: true, passive: true });
      window.addEventListener('resize', this.onResize, { passive: true });
      this.observeRoot();
      window.addEventListener('load', this.onResize, { once: true });
      document.addEventListener('visibilitychange', this.onVisibility);
      try {
        document.fonts?.ready?.then(() => this.schedule()).catch(() => {});
      } catch (_) {
        // Fonts may be unavailable in older or synthetic documents.
      }
    }

    setEnabled(enabled) {
      this.enabled = enabled;
      if (enabled) this.schedule();
      else {
        this.pending = false;
        clearTimeout(this.timer);
        this.timer = 0;
        cancelAnimationFrame(this.frame);
        this.frame = 0;
      }
    }

    schedule() {
      if (!this.enabled) return;
      this.pending = true;
      if (document.hidden) return;
      if (this.timer || this.frame) return;
      const delay = Math.min(MAX_REBUILD_DELAY,
        Math.max(MIN_REBUILD_DELAY, 2 * this.lastRebuildMs));
      const sinceLast = this.lastRebuildEnd ? nowMs() - this.lastRebuildEnd : Infinity;
      const wait = Number.isFinite(sinceLast) && sinceLast < delay
        ? Math.max(0, delay - sinceLast) : delay;
      this.timer = window.setTimeout(() => {
        this.timer = 0;
        if (!this.enabled || document.hidden) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          if (!this.enabled || document.hidden) return;
          this.pending = false;
          this.rebuild();
        });
      }, wait);
    }

    rebuild() {
      const rootElement = this.root || document.body;
      if (!this.enabled || !rootElement) return;
      const startedAt = nowMs();
      const bounds = viewportBounds(0.25, 0.25);
      const viewport = {
        left: 0,
        top: 0,
        right: Math.max(1, window.innerWidth),
        bottom: Math.max(1, window.innerHeight)
      };
      const scrollX = window.scrollX || window.pageXOffset || 0;
      const scrollY = window.scrollY || window.pageYOffset || 0;
      const docBounds = translateBounds(bounds, scrollX, scrollY);
      const clipCache = new WeakMap();
      const clipStyles = new WeakMap();
      const clipRectFor = element => {
        if (!element || element === document.documentElement) return viewport;
        let rect = clipCache.get(element);
        if (rect !== undefined) return rect;
        const parentRect = clipRectFor(element.parentElement);
        rect = parentRect;
        if (clipsOverflow(element, clipStyles)) {
          const box = element.getBoundingClientRect();
          rect = {
            left: Math.max(parentRect.left, box.left),
            top: Math.max(parentRect.top, box.top),
            right: Math.min(parentRect.right, box.right),
            bottom: Math.min(parentRect.bottom, box.bottom)
          };
        }
        clipCache.set(element, rect);
        return rect;
      };
      const charCache = this.charCache;
      const rawChars = [];
      const nodes = [];
      const nodeLookup = new WeakMap();
      const lineHeights = new WeakMap();
      const blockKeys = new WeakMap();
      let measured = 0;
      let capped = false;
      const walker = document.createTreeWalker(
        rootElement,
        NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
        {
          acceptNode: node => {
            if (node.nodeType === Node.ELEMENT_NODE) {
              return isVisibleElement(node, bounds) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
            }
            return node.nodeValue ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
          }
        }
      );

      try {
        let node;
        const measurementRange = this.range || (this.range = document.createRange());
        while ((node = walker.nextNode())) {
          if (capped) break;
          if (node.nodeType !== Node.TEXT_NODE) continue;
          const text = node.nodeValue;
          if (!text) continue;
          const wholeRect = rangeRectWith(measurementRange, node, 0, text.length);
          if (!wholeRect || !intersects(wholeRect, bounds)) continue;
          const clipViewport = clipRectFor(node.parentElement);
          if (!intersects(wholeRect, clipViewport)) continue;
          const docClip = translateBounds(clipViewport, scrollX, scrollY);
          const wholeDocRect = translateRect(wholeRect, scrollX, scrollY);
          let entry = charCache.get(node);
          if (!entry || entry.text !== text || !sameDocBox(entry.box, wholeDocRect)) {
            const parts = entry && entry.text === text ? entry.parts : graphemeParts(text);
            entry = { text, box: wholeDocRect, parts, rects: new Map() };
            charCache.set(node, entry);
          }
          const parts = entry.parts;
          const partCount = parts.length;
          if (!partCount) continue;
          const vTopDoc = Math.max(bounds.top, clipViewport.top) + scrollY;
          const vBottomDoc = Math.min(bounds.bottom, clipViewport.bottom) + scrollY;
          if (vTopDoc > vBottomDoc) continue;
          const xMinDoc = Math.max(docBounds.left, docClip.left);
          const xMaxDoc = Math.min(docBounds.right, docClip.right);
          if (xMinDoc > xMaxDoc) continue;
          const fullyInVertical = wholeDocRect.top >= vTopDoc - SEARCH_PADDING &&
            wholeDocRect.bottom <= vBottomDoc + SEARCH_PADDING;
          const fullyInHorizontal = wholeDocRect.left >= xMinDoc - SEARCH_PADDING &&
            wholeDocRect.right <= xMaxDoc + SEARCH_PADDING;
          const longNode = partCount > SMALL_NODE_GRAPHEMES;
          const singleLine = longNode &&
            wholeDocRect.height <= lineHeightFor(node, lineHeights) * 1.5;
          let rtl = false;
          if (singleLine) {
            try {
              rtl = getComputedStyle(node.parentElement).direction === 'rtl';
            } catch (_) {
              rtl = false;
            }
          }
          const horizontalWindow = singleLine && !rtl && longNode && !fullyInHorizontal;
          let lo = 0;
          let hi = partCount - 1;
          if ((!fullyInVertical || horizontalWindow) && longNode) {
            const rectAt = index => {
              if (entry.rects.has(index)) return entry.rects.get(index);
              const part = parts[index];
              let docRect = null;
              if (!C0_CONTROL.test(part.text)) {
                const measuredRect = rangeRectWith(measurementRange, node, part.start, part.end);
                docRect = measuredRect ? translateRect(measuredRect, scrollX, scrollY) : null;
              }
              entry.rects.set(index, docRect);
              return docRect;
            };
            const neighborRectAt = index => {
              let rect = rectAt(index);
              if (rect) return rect;
              for (let distance = 1; distance <= 64; distance += 1) {
                const before = index - distance;
                if (before >= 0) {
                  rect = rectAt(before);
                  if (rect) return rect;
                }
                const after = index + distance;
                if (after < partCount) {
                  rect = rectAt(after);
                  if (rect) return rect;
                }
                if (before < 0 && after >= partCount) break;
              }
              return null;
            };
            if (!fullyInVertical) {
              let low = 0;
              let high = partCount;
              while (low < high) {
                const mid = (low + high) >>> 1;
                const rect = neighborRectAt(mid);
                if (!rect || rect.bottom >= vTopDoc - SEARCH_PADDING) high = mid;
                else low = mid + 1;
              }
              lo = low;
              low = 0;
              high = partCount;
              while (low < high) {
                const mid = (low + high) >>> 1;
                const rect = neighborRectAt(mid);
                if (rect && rect.top > vBottomDoc + SEARCH_PADDING) high = mid;
                else low = mid + 1;
              }
              hi = low - 1;
            }
            if (horizontalWindow && lo <= hi) {
              // A single LTR line has monotonically increasing char rects along x.
              // Multi-line nodes reset x per line, so only apply this to one line.
              let low = 0;
              let high = partCount;
              while (low < high) {
                const mid = (low + high) >>> 1;
                const rect = neighborRectAt(mid);
                if (!rect || rect.right >= xMinDoc - SEARCH_PADDING) high = mid;
                else low = mid + 1;
              }
              const horizontalLo = low;
              low = 0;
              high = partCount;
              while (low < high) {
                const mid = (low + high) >>> 1;
                const rect = neighborRectAt(mid);
                if (rect && rect.left > xMaxDoc + SEARCH_PADDING) high = mid;
                else low = mid + 1;
              }
              const horizontalHi = low - 1;
              lo = Math.max(lo, horizontalLo);
              hi = Math.min(hi, horizontalHi);
            }
          }
          if (lo > hi) continue;
          const info = { node, text: '', endOffset: 0, chars: [] };
          for (let i = lo; i <= hi; i += 1) {
            if (measured >= MAX_CHARS) {
              capped = true;
              break;
            }
            measured += 1;
            const part = parts[i];
            info.endOffset = part.end;
            if (C0_CONTROL.test(part.text)) continue;
            let rectDoc;
            let rect;
            if (entry.rects.has(i)) {
              rectDoc = entry.rects.get(i);
              if (!rectDoc) continue;
              if (!intersects(rectDoc, docBounds) || !intersects(rectDoc, docClip)) continue;
              rect = translateRect(rectDoc, -scrollX, -scrollY);
            } else {
              const measuredRect = rangeRectWith(measurementRange, node, part.start, part.end);
              rectDoc = measuredRect ? translateRect(measuredRect, scrollX, scrollY) : null;
              entry.rects.set(i, rectDoc);
              if (!rectDoc || !intersects(rectDoc, docBounds) || !intersects(rectDoc, docClip)) continue;
              rect = measuredRect;
            }
            const character = {
              node,
              start: part.start,
              end: part.end,
              text: part.text,
              rect,
              lineHeight: lineHeightFor(node, lineHeights),
              blockKey: blockKeyFor(node, blockKeys),
              nodeInfo: info,
              lineIndex: -1,
              charIndex: -1,
              absIndex: -1
            };
            rawChars.push(character);
            info.chars.push(character);
          }
          if (info.chars.length) {
            info.text = text.slice(0, info.endOffset);
            nodeLookup.set(node, info);
            nodes.push(info);
          }
          if (measured >= MAX_CHARS) capped = true;
        }
      } catch (_) {
        // A node may be detached or mutated while the index is being built.
      }

      rawChars.sort((a, b) => {
        const vertical = (a.rect.top + a.rect.bottom) / 2 - (b.rect.top + b.rect.bottom) / 2;
        return vertical || a.rect.left - b.rect.left;
      });

      const rows = [];
      for (const character of rawChars) {
        const center = (character.rect.top + character.rect.bottom) / 2;
        let row = null;
        for (let i = rows.length - 1; i >= 0; i -= 1) {
          if (center - rows[i].center > 4) break;
          if (Math.abs(center - rows[i].center) <= 4) {
            row = rows[i];
            break;
          }
        }
        if (!row) {
          row = { center, sum: 0, count: 0, chars: [] };
          rows.push(row);
        }
        row.chars.push(character);
        row.sum += center;
        row.count += 1;
        row.center = row.sum / row.count;
      }

      const lines = [];
      for (const row of rows) {
        row.chars.sort((a, b) => a.rect.left - b.rect.left || a.rect.top - b.rect.top);
        let run = [];
        const finishRun = () => {
          if (!run.length) return;
          let top = Infinity;
          let bottom = -Infinity;
          let height = 0;
          let left = Infinity;
          let right = -Infinity;
          let text = '';
          for (const item of run) {
            top = Math.min(top, item.rect.top);
            bottom = Math.max(bottom, item.rect.bottom);
            height = Math.max(height, item.lineHeight, item.rect.height);
            left = Math.min(left, item.rect.left);
            right = Math.max(right, item.rect.right);
            text += item.text;
          }
          lines.push({ chars: run, text, top, bottom, height, left, right, blockKey: run[0].blockKey });
          run = [];
        };
        for (const character of row.chars) {
          if (run.length) {
            const previous = run[run.length - 1];
            const gap = character.rect.left - previous.rect.right;
            const threshold = Math.max(24, 2 * Math.max(character.lineHeight, previous.lineHeight));
            if (gap > threshold) finishRun();
          }
          run.push(character);
        }
        finishRun();
      }

      lines.sort((a, b) => a.top - b.top || a.left - b.left);
      const chars = [];
      let absIndex = 0;
      for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
        const line = lines[lineIndex];
        for (let charIndex = 0; charIndex < line.chars.length; charIndex += 1) {
          const character = line.chars[charIndex];
          character.lineIndex = lineIndex;
          character.charIndex = charIndex;
          character.absIndex = absIndex++;
          chars.push(character);
        }
      }

      this.lines = lines;
      this.chars = chars;
      this.nodes = nodes;
      this.nodeLookup = nodeLookup;
      if (this.onRebuild) this.onRebuild(this);
      const finishedAt = nowMs();
      this.lastRebuildMs = Math.max(0, finishedAt - startedAt);
      this.lastRebuildEnd = finishedAt;
    }

    findChar(node, offset) {
      const info = this.nodeLookup.get(node);
      if (!info) return null;
      let nearest = null;
      let distance = Infinity;
      for (const character of info.chars) {
        if (offset >= character.start && offset < character.end) return character;
        const nextDistance = Math.abs(character.start - offset);
        if (nextDistance < distance) {
          distance = nextDistance;
          nearest = character;
        }
      }
      return nearest;
    }

    charAtOffset(node, offset) {
      return this.findChar(node, offset);
    }

    getRangeRect(node, start, end) {
      const range = this.range || (this.range = document.createRange());
      return rangeRectWith(range, node, start, end);
    }

    static graphemes(text) {
      return graphemes(text);
    }
  }

  root.Indexer = TextIndexer;
  root.indexerBounds = viewportBounds;
})(globalThis.VimFlash = globalThis.VimFlash || {});
