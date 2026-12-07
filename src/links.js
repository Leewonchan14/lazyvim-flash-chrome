(function (root) {
  'use strict';

  const MAX_ITEMS = 52;
  const SKIP = 'lazyvim-flash-host, #lazyvim-flash-host, [aria-hidden="true" i]';
  const EXTRA = 'a[href], area[href], button, input, textarea, select, summary, ' +
    '[role="button"], [role="link"], [role="tab"], [role="checkbox"], ' +
    '[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"], ' +
    '[role="option"], [role="switch"], [onclick]';

  const asRect = ({ x, y, left, top, right, bottom, width, height }) =>
    ({ x, y, left, top, right, bottom, width, height });

  function kindFor(element) {
    if (element.matches('a[href], area[href]')) return 'link';
    if (element.matches('input, select, textarea')) return 'input';
    return 'button';
  }

  function hrefFor(element, kind) {
    if (kind !== 'link') return '';
    const href = element.href;
    return typeof href === 'string' && href ? href : element.getAttribute('href') || '';
  }

  function excluded(element) {
    return Boolean(element.closest(SKIP)) ||
      element.matches(':disabled') ||
      element.getAttribute('aria-disabled') === 'true';
  }

  function visibleRect(element) {
    if (!element.isConnected || element.hidden) return null;
    let style = null;
    try {
      style = window.getComputedStyle(element);
    } catch (_) {
      return null;
    }
    if (!style || style.display === 'none' || style.visibility === 'hidden' ||
        style.visibility === 'collapse' || style.pointerEvents === 'none') {
      return null;
    }
    const rect = element.getBoundingClientRect();
    const display = style.display;
    if ((rect.width <= 0 || rect.height <= 0) && display === 'contents') {
      const range = document.createRange();
      range.selectNodeContents(element);
      const rangeRect = range.getBoundingClientRect();
      if (rangeRect.width > 0 && rangeRect.height > 0) {
        const cx = rangeRect.left + rangeRect.width / 2;
        const cy = rangeRect.top + rangeRect.height / 2;
        if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) return null;
        return rangeRect;
      }
    }
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (display !== 'contents' && typeof element.checkVisibility === 'function' &&
        !element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      return null;
    }
    if (Number(style.opacity) === 0) return null;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) return null;
    if (rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
      return null;
    }
    return rect;
  }

  function collect(rootElement) {
    if (!(rootElement instanceof Element)) return [];
    const elements = globalThis.tabbable
      ? globalThis.tabbable.tabbable(rootElement, { includeContainer: false, displayCheck: 'full' })
      : [];
    for (const element of rootElement.querySelectorAll(EXTRA)) elements.push(element);
    const seen = new Set();
    const candidates = [];
    for (const element of elements) {
      if (seen.has(element) || excluded(element)) continue;
      seen.add(element);
      const rect = visibleRect(element);
      if (!rect) continue;
      const kind = kindFor(element);
      candidates.push({ element, rect: asRect(rect), kind, href: hrefFor(element, kind) });
    }

    const candidateElements = new Set(candidates.map(item => item.element));
    const hasInnerCandidate = new Set();
    for (const element of candidateElements) {
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        if (candidateElements.has(parent)) hasInnerCandidate.add(parent);
      }
    }
    return candidates.filter(item => !hasInnerCandidate.has(item.element));
  }

  root.Links = { MAX_ITEMS, collect };
})(globalThis.VimFlash = globalThis.VimFlash || {});
