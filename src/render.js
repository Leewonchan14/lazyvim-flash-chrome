(function (root) {
  'use strict';

  const STYLE = `
    :host {
      all: initial;
      position: fixed;
      left: 0;
      top: 0;
      width: 0;
      height: 0;
      z-index: 2147483647;
      pointer-events: none;
    }
    #layer {
      position: fixed;
      inset: 0;
      overflow: visible;
      pointer-events: none;
      color: #111;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    #layer[hidden] { display: none; }
    .cursor, .selection, .hint, .match, .pill, .toast { position: fixed; box-sizing: border-box; pointer-events: none; }
    .cursor {
      border: 1px solid rgba(255,157,0,.95);
      border-radius: 2px;
      background: rgba(255,157,0,.55);
      z-index: 6;
    }
    .cursor.visual { border-color: rgba(64,120,255,.95); background: rgba(64,120,255,.75); }
    .selection { z-index: 4; background: rgba(64,120,255,.35); }
    .match {
      z-index: 3;
      border-bottom: 2px solid rgba(255,157,0,.95);
      background: rgba(255,157,0,.16);
    }
    .hint {
      z-index: 7;
      width: var(--lv-hint-size, 16px);
      height: var(--lv-hint-size, 16px);
      display: flex;
      align-items: center;
      justify-content: center;
      border-radius: calc(var(--lv-hint-size, 16px) / 4);
      background: #ff9d00;
      color: #241700;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      font-weight: 700;
      font-size: var(--lv-hint-font, 11px);
      line-height: var(--lv-hint-size, 16px);
      box-shadow: 0 1px 3px rgba(0,0,0,.35);
    }
    .hint[hidden] { display: none !important; }
    .pill {
      z-index: 8;
      left: 50%;
      bottom: 18px;
      transform: translateX(-50%);
      min-width: 100px;
      max-width: calc(100vw - 24px);
      padding: 7px 12px;
      border: 1px solid #ff9d00;
      border-radius: 999px;
      background: rgba(24,22,19,.94);
      color: #fff;
      font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      text-align: center;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
    .toast {
      z-index: 9;
      left: 50%;
      bottom: 62px;
      transform: translateX(-50%);
      padding: 7px 11px;
      border-radius: 6px;
      background: rgba(24,22,19,.94);
      color: #fff;
      font: 12px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      white-space: nowrap;
    }
    .jump-panel {
      position: fixed;
      top: 14px;
      right: 14px;
      z-index: 10;
      box-sizing: border-box;
      width: max-content;
      max-width: min(380px, calc(100vw - 28px));
      padding: 9px 11px;
      border: 1px solid #ff9d00;
      border-radius: 6px;
      background: rgba(24,22,19,.94);
      color: #fff;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      pointer-events: none;
      overflow: hidden;
    }
    .state-badge {
      position: fixed;
      right: 10px;
      bottom: 10px;
      z-index: 8;
      box-sizing: border-box;
      padding: 3px 7px;
      border: 1px solid rgba(255,255,255,.18);
      border-radius: 999px;
      background: rgba(24,22,19,.55);
      color: rgba(255,255,255,.55);
      font: 10px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      white-space: nowrap;
      pointer-events: none;
      opacity: .55;
      transition: opacity .25s ease, border-color .25s ease;
    }
    .state-badge[data-state="on"] {
      border-color: rgba(255,157,0,.38);
      color: rgba(255,184,77,.72);
      opacity: .38;
    }
    .jump-panel[hidden] { display: none !important; }
    .jump-title { margin-bottom: 4px; color: #ffb84d; font-weight: 700; }
    .jump-row { overflow: hidden; text-overflow: ellipsis; white-space: pre; }
    .jump-separator { margin-top: 3px; color: rgba(255,255,255,.48); }
    .prefix-panel {
      position: fixed;
      right: 10px;
      bottom: 42px;
      z-index: 9;
      box-sizing: border-box;
      width: max-content;
      max-width: min(260px, calc(100vw - 20px));
      padding: 7px 9px;
      border: 1px solid #ff9d00;
      border-radius: 6px;
      background: rgba(24,22,19,.94);
      color: #fff;
      font: 11px/1.45 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      pointer-events: none;
      overflow: hidden;
    }
    .prefix-panel[hidden] { display: none !important; }
    .prefix-title { margin-bottom: 3px; color: #ffb84d; font-weight: 700; }
    .prefix-row { display: flex; gap: 9px; white-space: pre; }
    .prefix-key { min-width: 2.1em; color: #ffb84d; }
    .prefix-desc { color: rgba(255,255,255,.85); }
  `;

  const PREFIX_MENUS = {
    g: [
      ['gg', 'first line / top'],
      ['ge', 'previous word end'],
      ['gE', 'previous WORD end'],
      ['g_', 'first non-blank'],
      ['gJ', 'jump list panel'],
      ['gf', 'link hints (current tab)'],
      ['gF', 'link hints (new tab)'],
      ['gi', 'first input'],
      ['gI', 'last input']
    ],
    z: [
      ['zz', 'center'],
      ['zt', 'top'],
      ['zb', 'bottom']
    ],
    f: [['<char>', 'find character (forward)']],
    F: [['<char>', 'find character (backward)']],
    t: [['<char>', 'till character (forward)']],
    T: [['<char>', 'till character (backward)']],
    m: [['a-z', 'set mark']],
    "'": [['a-z', 'jump to mark']],
    '`': [['a-z', 'jump to mark']]
  };

  function setRect(element, rect, width = rect.width, height = rect.height) {
    const left = rect.left + 'px';
    const top = rect.top + 'px';
    const nextWidth = Math.max(0, width) + 'px';
    const nextHeight = Math.max(0, height) + 'px';
    if (element.style.left !== left) element.style.left = left;
    if (element.style.top !== top) element.style.top = top;
    if (element.style.width !== nextWidth) element.style.width = nextWidth;
    if (element.style.height !== nextHeight) element.style.height = nextHeight;
  }

  function create(host) {
    const shadow = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = STYLE;
    const layer = document.createElement('div');
    layer.id = 'layer';
    layer.setAttribute('aria-hidden', 'true');
    const matches = document.createElement('div');
    const selections = document.createElement('div');
    const cursor = document.createElement('div');
    const hints = document.createElement('div');
    const pill = document.createElement('div');
    const toast = document.createElement('div');
    const stateBadge = document.createElement('div');
    const jumpPanel = document.createElement('div');
    jumpPanel.id = 'jump-panel';
    jumpPanel.className = 'jump-panel';
    jumpPanel.hidden = true;
    const prefixPanel = document.createElement('div');
    prefixPanel.id = 'prefix-panel';
    prefixPanel.className = 'prefix-panel';
    prefixPanel.hidden = true;
    const flashInput = document.createElement('input');
    flashInput.id = 'flash-input';
    flashInput.type = 'text';
    flashInput.autocomplete = 'off';
    flashInput.autocapitalize = 'off';
    flashInput.spellcheck = false;
    flashInput.inputMode = 'text';
    flashInput.tabIndex = -1;
    flashInput.setAttribute('aria-hidden', 'true');
    flashInput.style.cssText =
      'position:fixed;left:-10000px;top:0;width:1px;height:1px;opacity:0;';
    cursor.className = 'cursor';
    pill.className = 'pill';
    toast.className = 'toast';
    toast.hidden = true;
    stateBadge.className = 'state-badge';
    stateBadge.setAttribute('aria-hidden', 'true');
    layer.append(matches, selections, cursor, hints, pill, jumpPanel, prefixPanel, flashInput);
    shadow.append(style, layer, toast, stateBadge);

    const matchElements = [];
    const selectionElements = [];
    const hintElements = [];
    let hintSize = 16;
    let lastPill = '';
    let lastToast = '';
    let lastBadgeState = '';
    let lastPrefix = null;

    function applyHintSize(value) {
      const parsed = Number(value);
      hintSize = Number.isFinite(parsed)
        ? Math.min(24, Math.max(12, Math.round(parsed)))
        : 16;
      layer.style.setProperty('--lv-hint-size', hintSize + 'px');
      layer.style.setProperty('--lv-hint-font', Math.max(9, Math.round(hintSize * 0.7)) + 'px');
    }

    applyHintSize(hintSize);

    function updateRects(container, elements, rects, className) {
      while (elements.length < rects.length) {
        const element = document.createElement('div');
        element.className = className;
        elements.push(element);
        container.append(element);
      }
      for (let i = 0; i < elements.length; i += 1) {
        const element = elements[i];
        if (i < rects.length) {
          element.hidden = false;
          setRect(element, rects[i]);
        } else {
          element.hidden = true;
        }
      }
    }

    function updateHints(hintData) {
      while (hintElements.length < hintData.length) {
        const element = document.createElement('div');
        element.className = 'hint';
        hintElements.push(element);
        hints.append(element);
      }
      for (let i = 0; i < hintElements.length; i += 1) {
        const element = hintElements[i];
        if (i < hintData.length) {
          const hint = hintData[i];
          if (hint.placeholder) {
            element.hidden = true;
            continue;
          }
          element.hidden = false;
          if (element.textContent !== hint.label) element.textContent = hint.label;
          const label = hint.labelRect;
          const labelLeft = label.left ?? label.x ?? 0;
          const labelTop = label.top ?? label.y ?? 0;
          const labelWidth = label.width || 16;
          const labelHeight = label.height || 16;
          const rect = {
            left: labelLeft + (labelWidth - hintSize) / 2,
            top: labelTop + (labelHeight - hintSize) / 2,
            width: hintSize,
            height: hintSize
          };
          setRect(element, rect, hintSize, hintSize);
        } else {
          element.hidden = true;
        }
      }
    }

    function updateCursor(data) {
      const rect = data.cursorRect;
      const width = Math.max(6, rect.width || 0);
      const height = Math.max(14, rect.height || 0);
      setRect(cursor, rect, width, height);
      cursor.classList.toggle('visual', data.mode === 'visual' || data.mode === 'visual-line' || data.visualActive);
      const opacity = data.editable ? '.35' : '1';
      if (cursor.style.opacity !== opacity) cursor.style.opacity = opacity;
    }

    function updateStateBadge(enabled) {
      const nextState = enabled ? 'on' : 'off';
      if (nextState === lastBadgeState) return;
      lastBadgeState = nextState;
      stateBadge.textContent = enabled ? 'LazyVim ON' : 'LazyVim OFF';
      stateBadge.dataset.state = nextState;
    }

    function updateToast(text) {
      const nextToast = text || '';
      if (nextToast === lastToast) return;
      toast.textContent = nextToast;
      toast.hidden = !nextToast;
      lastToast = nextToast;
    }

    function updateJumpPanel(data) {
      const state = data.jumpList || { visible: false, back: [], forward: [] };
      jumpPanel.hidden = !state.visible;
      if (!state.visible) return;

      const back = (state.back || []).slice(-10);
      const forward = (state.forward || []).slice(0, Math.max(0, 10 - back.length));
      const content = document.createDocumentFragment();
      const title = document.createElement('div');
      title.className = 'jump-title';
      title.textContent = 'Jumps';
      content.append(title);

      if (!back.length && !forward.length) {
        const empty = document.createElement('div');
        empty.className = 'jump-row';
        empty.textContent = 'No jumps yet';
        content.append(empty);
      } else {
        for (let i = 0; i < back.length; i += 1) {
          const row = document.createElement('div');
          row.className = 'jump-row';
          row.textContent = (i === back.length - 1 ? '▶ ' : '  ') + (back[i].text || '');
          content.append(row);
        }
        if (forward.length) {
          const separator = document.createElement('div');
          separator.className = 'jump-separator';
          separator.textContent = 'forward ─';
          content.append(separator);
          for (const entry of forward) {
            const row = document.createElement('div');
            row.className = 'jump-row';
            row.textContent = '  ' + (entry.text || '');
            content.append(row);
          }
        }
      }
      jumpPanel.replaceChildren(content);
    }

    function updatePrefixPanel(prefix) {
      const nextPrefix = prefix || '';
      if (nextPrefix === lastPrefix) return;
      lastPrefix = nextPrefix;
      const rows = PREFIX_MENUS[nextPrefix];
      if (!rows) {
        prefixPanel.hidden = true;
        prefixPanel.replaceChildren();
        return;
      }
      const content = document.createDocumentFragment();
      const title = document.createElement('div');
      title.className = 'prefix-title';
      title.textContent = nextPrefix;
      content.append(title);
      for (const [key, description] of rows) {
        const row = document.createElement('div');
        row.className = 'prefix-row';
        const keyElement = document.createElement('span');
        keyElement.className = 'prefix-key';
        keyElement.textContent = key;
        const descElement = document.createElement('span');
        descElement.className = 'prefix-desc';
        descElement.textContent = description;
        row.append(keyElement, descElement);
        content.append(row);
      }
      prefixPanel.replaceChildren(content);
      prefixPanel.hidden = false;
    }

    return {
      flashInput,
      render(data) {
        updateStateBadge(Boolean(data.enabled));
        const hidden = !data.enabled;
        if (layer.hidden !== hidden) layer.hidden = hidden;
        updatePrefixPanel(hidden ? '' : data.prefix);
        if (hidden) return;

        updateCursor(data);
        updateRects(matches, matchElements, data.matchRects || [], 'match');
        updateRects(selections, selectionElements, data.selectionRects || [], 'selection');
        updateHints(data.hints || []);

        const nextPill = data.mode === 'flash'
          ? 's: ' + (data.flashQuery || '') + '\n' + (data.matchCount || 0) +
            ((data.matchCount || 0) === 1 ? ' match' : ' matches')
          : data.mode === 'links'
            ? 'Links: ' + (data.linkCount || 0)
            : '';
        if (nextPill !== lastPill) {
          pill.textContent = nextPill;
          lastPill = nextPill;
        }
        pill.hidden = data.mode !== 'flash' && data.mode !== 'links';
        updateToast(data.toastText);
        updateJumpPanel(data);
      },
      updateCursor(data) {
        if (data.enabled) updateCursor(data);
      },
      setHintSize(value) {
        applyHintSize(value);
      },
      setToast(text) {
        updateToast(text);
      }
    };
  }

  root.Renderer = { create };
})(globalThis.VimFlash = globalThis.VimFlash || {});
