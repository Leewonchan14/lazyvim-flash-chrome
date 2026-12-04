(() => {
  'use strict';

  const { h, render } = preact;
  const { useState, useEffect, useRef } = preactHooks;
  const html = htm.bind(h);

  const DEFAULTS = Object.freeze({ enabled: true, hintSize: 16 });
  const MIN_HINT_SIZE = 12;
  const MAX_HINT_SIZE = 24;
  const EXPORT_NAME = 'lazyvim-flash-settings.json';

  const storage = () => {
    try { return typeof chrome !== 'undefined' && chrome.storage?.sync ? chrome.storage.sync : null; }
    catch (_) { return null; }
  };

  const validHintSize = value => typeof value === 'number' && Number.isInteger(value) && value >= MIN_HINT_SIZE && value <= MAX_HINT_SIZE;

  function clampHintSize(value) {
    if (typeof value === 'string' && value.trim() === '') return DEFAULTS.hintSize;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) return DEFAULTS.hintSize;
    return Math.min(MAX_HINT_SIZE, Math.max(MIN_HINT_SIZE, Math.round(parsed)));
  }

  function sanitizeSettings(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const invalid = typeof source.enabled !== 'boolean' || !validHintSize(source.hintSize);
    return {
      settings: {
        enabled: typeof source.enabled === 'boolean' ? source.enabled : DEFAULTS.enabled,
        hintSize: validHintSize(source.hintSize) ? source.hintSize : DEFAULTS.hintSize
      }, invalid
    };
  }

  const KEYMAP = [
    [[['h', 'j', 'k', 'l']], 'Character / visual-line motion'],
    [[['w', 'b', 'e'], ' · ', ['W', 'B', 'E']], 'Word / WORD motion'],
    [[['0', '^', '$'], ' · ', ['g_']], 'Line start, first non-space, end'],
    [[['gg', 'G'], ' · ', ['H', 'M', 'L']], 'Indexed line / visible line'],
    [[['3j'], ' · ', ['3w'], ' · ', ['3G']], 'Counts; indexed target line'],
    [[['f', 'F', 't', 'T'], ' · ', [';', ',']], 'Find / repeat character'],
    [[['%'], ' · ', ['{', '}'], ' · ', ['(', ')']], 'Bracket / block / sentence'],
    [[['*', '#'], ' · ', ['n', 'N']], 'Word search / repeat'],
    [[['ma'], ' · ', ["'a"], ' · ', ['`a']], 'Set mark / jump to mark'],
    [[['Ctrl+d', 'Ctrl+u'], ' · ', ['Ctrl+f', 'Ctrl+b'], ' · ', ['zz', 'zt', 'zb']], 'Half / full page / align'],
    [[['v', 'V'], ' · ', ['o'], ' · ', ['y', 'Y']], 'Char / line selection, swap, copy'],
    [[['s'], ' or ', ['/'], ' · query · label'], 'Flash jump; Hangul IME supported'],
    [[['g f'], ' · ', ['g F']], 'Link hints'],
    [[['Ctrl+o', 'Ctrl+i'], ' · ', ['g J']], 'Jump back / forward; toggle jump list'],
    [[['Enter'], ' · ', ['gi', 'gI']], 'Cursor click / input focus'],
    [[['?'], ' · ', ['Esc']], 'Open help / close help, cancel']
  ];

  const kbd = keys => keys.map((key, index) => html`${index ? ' ' : ''}<kbd>${key}</kbd>`);
  const keysCell = parts => parts.map(part => (typeof part === 'string' ? part : kbd(part)));

  function Options() {
    const [status, setStatus] = useState({ text: 'Loading settings…', tone: '' });
    const enabledRef = useRef(null);
    const hintRef = useRef(null);
    const fileRef = useRef(null);

    const applyControls = settings => {
      if (enabledRef.current) enabledRef.current.checked = settings.enabled;
      if (hintRef.current) hintRef.current.value = String(settings.hintSize);
    };

    const save = (settings, message, tone = 'ok') => {
      const sync = storage();
      if (!sync) return setStatus({ text: 'Extension storage unavailable', tone: 'error' });
      try {
        sync.set(settings, () => {
          if (chrome.runtime?.lastError) return setStatus({ text: 'Could not save settings', tone: 'error' });
          setStatus({ text: message, tone });
        });
      } catch (_) {
        setStatus({ text: 'Could not save settings', tone: 'error' });
      }
    };

    const readControls = () => ({ enabled: enabledRef.current.checked, hintSize: clampHintSize(hintRef.current.value) });

    const download = settings => {
      const payload = JSON.stringify(settings, null, 2) + '\n';
      const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
      const link = Object.assign(document.createElement('a'), { href: url, download: EXPORT_NAME, hidden: true });
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setStatus({ text: 'Exported ' + EXPORT_NAME, tone: 'ok' });
    };

    const importSettings = text => {
      let parsed;
      try { parsed = JSON.parse(text); } catch (_) { return setStatus({ text: 'Import failed: invalid JSON', tone: 'error' }); }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return setStatus({ text: 'Import failed: expected a settings object', tone: 'error' });
      const { settings, invalid } = sanitizeSettings(parsed);
      applyControls(settings);
      save(settings, invalid ? 'Imported settings; invalid values reset to defaults' : 'Imported settings');
    };

    useEffect(() => {
      const sync = storage();
      if (!sync) {
        applyControls(DEFAULTS);
        return setStatus({ text: 'Extension storage unavailable', tone: 'error' });
      }
      try {
        sync.get(DEFAULTS, result => {
          if (chrome.runtime?.lastError) {
            applyControls(DEFAULTS);
            return setStatus({ text: 'Could not read settings', tone: 'error' });
          }
          applyControls(sanitizeSettings(result).settings);
          setStatus({ text: 'Settings loaded', tone: '' });
        });
      } catch (_) {
        applyControls(DEFAULTS);
        setStatus({ text: 'Could not read settings', tone: 'error' });
      }
    }, []);

    useEffect(() => {
      try {
        if (typeof chrome === 'undefined' || !chrome.storage?.onChanged) return undefined;
        const listener = (changes, area) => {
          if (area !== 'sync') return;
          if (changes.enabled) enabledRef.current.checked = changes.enabled.newValue !== false;
          if (changes.hintSize) hintRef.current.value = String(sanitizeSettings({ enabled: enabledRef.current.checked, hintSize: changes.hintSize.newValue }).settings.hintSize);
        };
        chrome.storage.onChanged.addListener(listener);
        return () => chrome.storage.onChanged.removeListener(listener);
      } catch (_) {
        // Live updates are best-effort; the page still reads and writes settings.
        return undefined;
      }
    }, []);

    const saveHintSize = value => save({ hintSize: value }, 'Saved');
    const onEnabled = event => save({ enabled: event.currentTarget.checked }, 'Saved');
    const onHintInput = event => { const value = Number(event.currentTarget.value); if (event.currentTarget.value.trim() !== '' && validHintSize(value)) saveHintSize(value); };
    const onHintChange = event => { const next = clampHintSize(event.currentTarget.value); event.currentTarget.value = String(next); saveHintSize(next); };
    const onEnter = event => { if (event.key !== 'Enter') return; event.preventDefault(); event.currentTarget.blur(); };
    const onReset = () => {
      if (!window.confirm('Reset LazyVim Flash settings to defaults (enabled, 16px)?')) return;
      applyControls(DEFAULTS);
      save({ ...DEFAULTS }, 'Reset to defaults');
    };
    const onFile = async event => {
      const file = event.currentTarget.files?.[0];
      fileRef.current.value = '';
      if (!file) return;
      try {
        importSettings(await file.text());
      } catch (_) {
        setStatus({ text: 'Import failed: could not read file', tone: 'error' });
      }
    };

    return html`<main class="page">
      <header class="page-header">
        <div class="brand"><img class="logo" src="../icons/icon48.png" alt="" /><div><h1>LazyVim Flash</h1><p class="subtitle">Options</p></div></div>
        <p id="status" class="status" role="status" aria-live="polite" aria-atomic="true" data-tone=${status.tone || undefined}>${status.text}</p>
      </header>
      <section class="panel" aria-labelledby="general-title">
        <h2 id="general-title">General</h2>
        <div class="row">
          <div class="row-copy"><label for="enabled">Enable LazyVim Flash</label><p id="enabled-help" class="help">Vim-style navigation and hints on every page.</p></div>
          <label class="switch" aria-label="Enable LazyVim Flash"><input id="enabled" ref=${enabledRef} type="checkbox" aria-describedby="enabled-help" defaultChecked=${DEFAULTS.enabled} onChange=${onEnabled} /><span class="track" aria-hidden="true"></span></label>
        </div>
        <div class="row">
          <div class="row-copy"><label for="hint-size">Hint badge size</label><p id="hint-size-help" class="help">12–24px, applied to flash and link hint badges. Default 16px.</p></div>
          <div class="size-control"><input id="hint-size" ref=${hintRef} type="number" min="12" max="24" step="1" inputmode="numeric" aria-describedby="hint-size-help" defaultValue=${String(DEFAULTS.hintSize)} onInput=${onHintInput} onChange=${onHintChange} onKeyDown=${onEnter} /><span aria-hidden="true">px</span></div>
        </div>
      </section>
      <section class="panel" aria-labelledby="shortcut-title">
        <h2 id="shortcut-title">Toggle shortcut</h2>
        <p class="shortcut"><kbd>Alt</kbd>+<kbd>Shift</kbd>+<kbd>L</kbd></p>
        <p class="help">Customizable at <code>chrome://extensions/shortcuts</code>.</p>
      </section>
      <section class="panel" aria-labelledby="keymap-title">
        <h2 id="keymap-title">Keymap</h2>
        <div class="table-wrap"><table aria-labelledby="keymap-title">
          <thead><tr><th scope="col">Keys</th><th scope="col">Action</th></tr></thead>
          <tbody>${KEYMAP.map(([parts, action]) => html`<tr><th scope="row">${keysCell(parts)}</th><td>${action}</td></tr>`)}</tbody>
        </table></div>
      </section>
      <section class="panel" aria-labelledby="backup-title">
        <h2 id="backup-title">Backup</h2>
        <p class="help">Export or import these settings as JSON. Only enabled and hintSize are read.</p>
        <div class="buttons">
          <button id="export" class="button" type="button" onClick=${() => download(readControls())}>Export settings</button>
          <button id="import" class="button" type="button" onClick=${() => fileRef.current.click()}>Import settings</button>
          <button id="reset" class="button danger" type="button" onClick=${onReset}>Reset to defaults</button>
          <input id="import-file" ref=${fileRef} type="file" accept="application/json,.json" hidden onChange=${onFile} />
        </div>
      </section>
    </main>`;
  }

  render(html`<${Options} />`, document.getElementById('root'));
})();
