(function (root) {
  'use strict';

  const MAX_ITEMS = 52;
  const HOST_SELECTOR = 'lazyvim-flash-host, #lazyvim-flash-host';
  const SELECTORS = [
    'a[href]',
    'area[href]',
    'button',
    'input:not([type="hidden"])',
    'select',
    'textarea',
    'summary',
    '[role="button"]',
    '[role="link"]',
    '[role="tab"]',
    '[role="checkbox"]',
    '[onclick]',
    '[tabindex]:not([tabindex="-1"])'
  ].join(',');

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

  function kindFor(element) {
    if (element.matches('a[href], area[href]')) return 'link';
    if (element.matches('input, select, textarea')) return 'input';
    return 'button';
  }

  function hrefFor(element, kind) {
    if (kind !== 'link') return '';
    const href = element.href;
    if (typeof href === 'string' && href) return href;
    return element.getAttribute('href') || '';
  }

  function excluded(element) {
    if (element.closest(HOST_SELECTOR)) return true;
    if (element.matches(':disabled')) return true;
    if (element.getAttribute('aria-disabled') === 'true') return true;
    if (element.closest('[aria-hidden="true" i]')) return true;
    return false;
  }

  function visibleRect(element) {
    if (!element.isConnected) return null;
    if (element.hidden) return null;
    if (element.matches('input[type="hidden" i]')) return null;
    let style = null;
    try {
      style = window.getComputedStyle(element);
    } catch (_) {
      return null;
    }
    if (!style) return null;
    if (style.display === 'none' || style.visibility === 'hidden' ||
        style.visibility === 'collapse' || style.pointerEvents === 'none') {
      return null;
    }
    const rect = element.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    if (rect.right <= 0 || rect.bottom <= 0 ||
        rect.left >= window.innerWidth || rect.top >= window.innerHeight) {
      return null;
    }
    return rect;
  }

  function collect(rootElement) {
    if (!(rootElement instanceof Element)) return [];
    const candidates = [];
    const seen = new Set();
    for (const element of rootElement.querySelectorAll(SELECTORS)) {
      if (seen.has(element)) continue;
      seen.add(element);
      if (excluded(element)) continue;
      const rect = visibleRect(element);
      if (!rect) continue;
      const kind = kindFor(element);
      candidates.push({
        element,
        rect: asRect(rect),
        kind,
        href: hrefFor(element, kind)
      });
    }

    const candidateElements = new Set(candidates.map(item => item.element));
    const hasInnerCandidate = new Set();
    for (const element of candidateElements) {
      let parent = element.parentElement;
      while (parent) {
        if (candidateElements.has(parent)) hasInnerCandidate.add(parent);
        parent = parent.parentElement;
      }
    }

    return candidates
      .filter(item => !hasInnerCandidate.has(item.element))
      .slice(0, MAX_ITEMS);
  }

  root.Links = { MAX_ITEMS, collect };
})(globalThis.VimFlash = globalThis.VimFlash || {});
