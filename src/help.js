(function (root) {
  'use strict';

  const OVERLAY_ID = 'lazyvim-help';
  const MODE_LABELS = {
    normal: 'Normal',
    visual: 'Visual',
    'visual-line': 'Visual line',
    flash: 'Flash',
    links: 'Link hints',
  };
  const STYLE = `
    #${OVERLAY_ID} {
      position: fixed;
      top: 50%;
      left: 50%;
      transform: translate(-50%, -50%);
      z-index: 2147483646;
      display: flex;
      flex-direction: column;
      box-sizing: border-box;
      width: min(640px, calc(100vw - 32px));
      max-height: min(72vh, 620px);
      overflow: hidden;
      border: 1px solid #ff9d00;
      border-radius: 10px;
      background: #1b1916;
      color: #f4f1ea;
      box-shadow: 0 18px 50px rgba(0, 0, 0, .55);
      font: 12px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      text-align: left;
      pointer-events: auto;
    }
    #${OVERLAY_ID}[hidden] { display: none !important; }
    .lv-help-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 12px 14px 9px;
      border-bottom: 1px solid rgba(255, 157, 0, .35);
      background: #221f1b;
    }
    .lv-help-title {
      margin: 0;
      color: #ffb84d;
      font: 700 14px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .lv-help-close {
      flex: 0 0 auto;
      width: 28px;
      height: 28px;
      padding: 0;
      border: 1px solid rgba(255, 255, 255, .22);
      border-radius: 6px;
      background: transparent;
      color: #f4f1ea;
      font: 700 16px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      cursor: pointer;
    }
    .lv-help-close:hover { border-color: #ff9d00; color: #ffb84d; }
    .lv-help-close:focus-visible,
    .lv-help-options:focus-visible {
      outline: 2px solid #3b82f6;
      outline-offset: 2px;
    }
    .lv-help-summary {
      margin: 0;
      padding: 8px 14px;
      color: #c9c3b8;
      border-bottom: 1px solid rgba(255, 255, 255, .08);
    }
    .lv-help-summary strong { color: #ffb84d; font-weight: 700; }
    .lv-help-body {
      overflow: auto;
      padding: 4px 14px 12px;
      overscroll-behavior: contain;
    }
    .lv-help-section { margin: 10px 0 0; }
    .lv-help-section h3 {
      margin: 0 0 3px;
      color: #ffb84d;
      font: 700 11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      text-transform: uppercase;
      letter-spacing: .06em;
    }
    .lv-help-line {
      margin: 0 0 2px;
      color: #e7e1d7;
      overflow-wrap: anywhere;
    }
    .lv-help kbd {
      display: inline-block;
      min-width: 10px;
      padding: 0 4px;
      border: 1px solid rgba(255, 255, 255, .22);
      border-bottom-width: 2px;
      border-radius: 4px;
      background: #2a2622;
      color: #fff;
      font: 11px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      white-space: nowrap;
    }
    .lv-help-footer {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 9px 14px 11px;
      border-top: 1px solid rgba(255, 255, 255, .08);
      background: #221f1b;
    }
    .lv-help-footer-note { color: #a8a29a; }
    .lv-help-options {
      flex: 0 0 auto;
      padding: 5px 10px;
      border: 1px solid #ff9d00;
      border-radius: 6px;
      background: rgba(255, 157, 0, .14);
      color: #ffb84d;
      font: 700 11px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      cursor: pointer;
    }
    .lv-help-options:hover { background: rgba(255, 157, 0, .28); }
  `;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function key(text) {
    return element('kbd', '', text);
  }

  function line(parts) {
    const node = element('p', 'lv-help-line');
    for (const part of parts) {
      node.append(typeof part === 'string' ? document.createTextNode(part) : part);
    }
    return node;
  }

  function section(title, lines) {
    const node = element('section', 'lv-help-section');
    const heading = element('h3', '', title);
    node.append(heading);
    for (const item of lines) node.append(item);
    return node;
  }

  function create(shadowRoot, callbacks = {}) {
    if (!shadowRoot || typeof shadowRoot.querySelector !== 'function') return null;
    if (shadowRoot.querySelector('#' + OVERLAY_ID)) return null;

    const style = document.createElement('style');
    style.setAttribute('data-lazyvim-help', '');
    style.textContent = STYLE;
    shadowRoot.append(style);

    const overlay = element('section');
    overlay.id = OVERLAY_ID;
    overlay.className = 'lv-help';
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'lazyvim-help-title');
    overlay.setAttribute('aria-describedby', 'lazyvim-help-summary');

    const header = element('div', 'lv-help-header');
    const title = element('h2', 'lv-help-title', 'LazyVim Flash — Help');
    title.id = 'lazyvim-help-title';
    const closeButton = element('button', 'lv-help-close', '×');
    closeButton.type = 'button';
    closeButton.setAttribute('aria-label', 'Close help');
    closeButton.title = 'Close help (Esc or ?)';
    header.append(title, closeButton);

    const summary = element('p', 'lv-help-summary');
    summary.id = 'lazyvim-help-summary';
    const modeLabel = element('strong', '', 'Normal');
    modeLabel.setAttribute('data-lazyvim-help-mode', '');
    summary.append('Mode: ', modeLabel, ' · Press ', key('?'), ' or ', key('Esc'), ' to close.');

    const body = element('div', 'lv-help-body');
    body.append(
      section('Toggle', [
        line([key('Alt+Shift+L'), ' — turn LazyVim Flash on or off']),
        line([key('Alt+F'), ' / ', key('⌥F'), ' — turn on + flash search'])
      ]),
      section('Motions', [
        line([key('h j k l'), ' character / visual-line motion · ', key('w b e'), ' words · ', key('gg G'), ' line ends']),
        line([key('f F t T'), ' · ', key('; ,'), ' repeat find · ', key('% { } ( )'), ' bracket / block / sentence']),
        line([key('* # n N'), ' word search · ', key('Ctrl+d / Ctrl+u'), ' half page · ', key('zz zt zb'), ' align'])
      ]),
      section('Flash', [
        line([key('s'), ' or ', key('/'), ' — flash hints; type a query, then a label']),
        line([key('Enter'), ' nearest match · ', key('Esc'), ' cancel · Hangul IME supported'])
      ]),
      section('Visual', [
        line([key('v'), ' / ', key('V'), ' — character / line selection · ', key('o'), ' swap ends · ', key('y'), ' / ', key('Y'), ' copy']),
        line(['Opening help keeps visual mode active.'])
      ]),
      section('Links', [
        line([key('g f'), ' · ', key('g F'), ' — link hints'])
      ]),
      section('Jump list', [
        line([key('Ctrl+o'), ' / ', key('Ctrl+i'), ' — jump back / forward · ', key('g J'), ' toggle jump list · ', key('Esc'), ' cancel'])
      ]),
      section('IME', [
        line(['Hangul jamo input is supported; toggle keys are ignored while composing.'])
      ])
    );

    const footer = element('div', 'lv-help-footer');
    footer.append(
      element('span', 'lv-help-footer-note', 'Settings are stored in chrome.storage.sync'),
      element('button', 'lv-help-options', 'Options')
    );
    const optionsButton = footer.querySelector('.lv-help-options');
    optionsButton.type = 'button';
    optionsButton.setAttribute('aria-label', 'Open LazyVim Flash options');

    overlay.append(header, summary, body, footer);
    shadowRoot.append(overlay);

    closeButton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (callbacks.onClose) callbacks.onClose();
      else overlay.hidden = true;
    });
    optionsButton.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (callbacks.onOptions) callbacks.onOptions();
    });

    function setMode(mode) {
      modeLabel.textContent = MODE_LABELS[mode] || MODE_LABELS.normal;
    }

    return {
      element: overlay,
      open(data = {}) {
        setMode(data.mode);
        overlay.hidden = false;
        try {
          closeButton.focus({ preventScroll: true });
        } catch (_) {
          try {
            closeButton.focus();
          } catch (_) {
            // Focus is best-effort in synthetic documents.
          }
        }
      },
      close() {
        overlay.hidden = true;
      },
      isOpen() {
        return !overlay.hidden;
      }
    };
  }

  root.Help = { create, OVERLAY_ID };
})(globalThis.VimFlash = globalThis.VimFlash || {});
