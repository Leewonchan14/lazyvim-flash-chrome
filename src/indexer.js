(function (root) {
  'use strict';

  const HOST_ID = 'lazyvim-flash-host';
  const SKIP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TEMPLATE'
  ]);
  const MAX_CHARS = 20000;
  const C0_CONTROL = /[\u0000-\u001F\u007F]/;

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
      this.onScroll = () => this.schedule();
      this.onResize = () => this.schedule();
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
        clearTimeout(this.timer);
        cancelAnimationFrame(this.frame);
      }
    }

    schedule() {
      if (!this.enabled) return;
      clearTimeout(this.timer);
      this.timer = window.setTimeout(() => {
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          if (this.enabled) this.rebuild();
        });
      }, 120);
    }

    rebuild() {
      const rootElement = this.root || document.body;
      if (!this.enabled || !rootElement) return;
      const bounds = viewportBounds(0.25, 0.25);
      const viewport = {
        left: 0,
        top: 0,
        right: Math.max(1, window.innerWidth),
        bottom: Math.max(1, window.innerHeight)
      };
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
          const available = MAX_CHARS - measured;
          const parts = graphemes(text, available + 1);
          const partCount = Math.min(available, parts.length);
          const clip = clipRectFor(node.parentElement);
          const info = { node, text: '', endOffset: 0, chars: [] };
          for (let i = 0; i < partCount; i += 1) {
            measured += 1;
            const part = parts[i];
            const end = parts[i + 1]?.start ?? text.length;
            info.endOffset = end;
            if (C0_CONTROL.test(part.text)) continue;
            const rect = rangeRectWith(measurementRange, node, part.start, end);
            if (!rect || !intersects(rect, bounds) || !intersects(rect, clip)) continue;
            const character = {
              node,
              start: part.start,
              end,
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
