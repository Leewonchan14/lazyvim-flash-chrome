(function (root) {
  'use strict';

  function selection(index, anchor, cursor, linewise = false) {
    if (!anchor || !cursor) return { chars: [], text: '', span: 0, rects: [], linewise };
    const firstLine = Math.min(anchor.lineIndex, cursor.lineIndex);
    const lastLine = Math.max(anchor.lineIndex, cursor.lineIndex);
    const first = Math.min(anchor.absIndex, cursor.absIndex);
    const last = Math.max(anchor.absIndex, cursor.absIndex);
    const selected = [];
    const lines = [];
    const rects = [];
    for (let lineIndex = firstLine; lineIndex <= lastLine; lineIndex += 1) {
      const line = index.lines[lineIndex];
      if (!line?.chars.length) continue;
      const chars = linewise
        ? line.chars
        : line.chars.filter(character => character.absIndex >= first && character.absIndex <= last);
      if (!chars.length) continue;
      selected.push(...chars);
      lines.push(linewise ? line.text : chars.map(character => character.text).join(''));
      let left = Infinity;
      let right = -Infinity;
      let top = Infinity;
      let height = 0;
      for (const character of chars) {
        left = Math.min(left, character.rect.left);
        right = Math.max(right, character.rect.right);
        top = Math.min(top, character.rect.top);
        height = Math.max(height, character.lineHeight, character.rect.height);
      }
      rects.push({ left, top, width: right - left, height });
    }
    return {
      chars: selected,
      text: lines.join('\n'),
      span: selected.length,
      rects,
      linewise
    };
  }

  async function copy(text, shadowRoot) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (_) {
      // Clipboard access may be unavailable outside a secure, user-activated context.
    }

    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('aria-hidden', 'true');
    textarea.tabIndex = -1;
    textarea.style.cssText = 'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;pointer-events:none;';
    const previous = document.activeElement;
    try {
      shadowRoot.append(textarea);
      textarea.focus();
      textarea.select();
      const copied = document.execCommand('copy');
      textarea.remove();
      if (previous && typeof previous.focus === 'function') previous.focus();
      return copied;
    } catch (_) {
      textarea.remove();
      if (previous && typeof previous.focus === 'function') previous.focus();
      return false;
    }
  }

  root.Visual = { selection, copy };
})(globalThis.VimFlash = globalThis.VimFlash || {});
