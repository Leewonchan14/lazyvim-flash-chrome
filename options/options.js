(() => {
  'use strict';

  const DEFAULTS = Object.freeze({ enabled: true, hintSize: 16 });
  const MIN_HINT_SIZE = 12;
  const MAX_HINT_SIZE = 24;
  const EXPORT_NAME = 'lazyvim-flash-settings.json';

  const enabledInput = document.getElementById('enabled');
  const hintSizeInput = document.getElementById('hint-size');
  const statusEl = document.getElementById('status');
  const exportButton = document.getElementById('export');
  const importButton = document.getElementById('import');
  const importFile = document.getElementById('import-file');
  const resetButton = document.getElementById('reset');

  function storage() {
    try {
      return typeof chrome !== 'undefined' && chrome.storage?.sync ? chrome.storage.sync : null;
    } catch (_) {
      return null;
    }
  }

  function validHintSize(value) {
    return typeof value === 'number' && Number.isInteger(value) &&
      value >= MIN_HINT_SIZE && value <= MAX_HINT_SIZE;
  }

  function clampHintSize(value) {
    if (typeof value === 'string' && value.trim() === '') return DEFAULTS.hintSize;
    const parsed = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(parsed)) return DEFAULTS.hintSize;
    return Math.min(MAX_HINT_SIZE, Math.max(MIN_HINT_SIZE, Math.round(parsed)));
  }

  function sanitizeSettings(raw) {
    const source = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const invalidEnabled = typeof source.enabled !== 'boolean';
    const invalidHintSize = !validHintSize(source.hintSize);
    return {
      settings: {
        enabled: invalidEnabled ? DEFAULTS.enabled : source.enabled,
        hintSize: invalidHintSize ? DEFAULTS.hintSize : source.hintSize
      },
      invalid: invalidEnabled || invalidHintSize
    };
  }

  function setStatus(message, tone = '') {
    statusEl.textContent = message;
    if (tone) statusEl.dataset.tone = tone;
    else delete statusEl.dataset.tone;
  }

  function applyControls(settings) {
    enabledInput.checked = settings.enabled;
    hintSizeInput.value = String(settings.hintSize);
  }

  function readControls() {
    return {
      enabled: enabledInput.checked,
      hintSize: clampHintSize(hintSizeInput.value)
    };
  }

  function save(settings, message, tone = 'ok') {
    const sync = storage();
    if (!sync) {
      setStatus('Extension storage unavailable', 'error');
      return;
    }
    try {
      sync.set(settings, () => {
        if (chrome.runtime?.lastError) {
          setStatus('Could not save settings', 'error');
          return;
        }
        setStatus(message, tone);
      });
    } catch (_) {
      setStatus('Could not save settings', 'error');
    }
  }

  function load() {
    const sync = storage();
    if (!sync) {
      applyControls(DEFAULTS);
      setStatus('Extension storage unavailable', 'error');
      return;
    }
    try {
      sync.get(DEFAULTS, result => {
        if (chrome.runtime?.lastError) {
          applyControls(DEFAULTS);
          setStatus('Could not read settings', 'error');
          return;
        }
        const { settings } = sanitizeSettings(result);
        applyControls(settings);
        setStatus('Settings loaded');
      });
    } catch (_) {
      applyControls(DEFAULTS);
      setStatus('Could not read settings', 'error');
    }
  }

  function download(settings) {
    const payload = JSON.stringify(settings, null, 2) + '\n';
    const blob = new Blob([payload], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = EXPORT_NAME;
    link.hidden = true;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setStatus('Exported ' + EXPORT_NAME, 'ok');
  }

  function importSettings(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (_) {
      setStatus('Import failed: invalid JSON', 'error');
      return;
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      setStatus('Import failed: expected a settings object', 'error');
      return;
    }
    const { settings, invalid } = sanitizeSettings(parsed);
    applyControls(settings);
    save(
      settings,
      invalid
        ? 'Imported settings; invalid values reset to defaults'
        : 'Imported settings'
    );
  }

  enabledInput.addEventListener('change', () => {
    save({ enabled: enabledInput.checked }, 'Saved');
  });

  hintSizeInput.addEventListener('input', () => {
    const raw = hintSizeInput.value;
    if (raw.trim() === '') return;
    const value = Number(raw);
    if (!validHintSize(value)) return;
    save({ hintSize: value }, 'Saved');
  });

  hintSizeInput.addEventListener('change', () => {
    const next = clampHintSize(hintSizeInput.value);
    hintSizeInput.value = String(next);
    save({ hintSize: next }, 'Saved');
  });

  hintSizeInput.addEventListener('keydown', event => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    hintSizeInput.blur();
  });

  exportButton.addEventListener('click', () => {
    download(readControls());
  });

  importButton.addEventListener('click', () => {
    importFile.click();
  });

  importFile.addEventListener('change', async () => {
    const file = importFile.files && importFile.files[0];
    importFile.value = '';
    if (!file) return;
    try {
      importSettings(await file.text());
    } catch (_) {
      setStatus('Import failed: could not read file', 'error');
    }
  });

  resetButton.addEventListener('click', () => {
    if (!window.confirm('Reset LazyVim Flash settings to defaults (enabled, 16px)?')) return;
    applyControls(DEFAULTS);
    save({ ...DEFAULTS }, 'Reset to defaults');
  });

  try {
    if (typeof chrome !== 'undefined' && chrome.storage?.onChanged) {
      chrome.storage.onChanged.addListener((changes, area) => {
        if (area !== 'sync') return;
        if (changes.enabled) enabledInput.checked = changes.enabled.newValue !== false;
        if (changes.hintSize) {
          hintSizeInput.value = String(sanitizeSettings({
            enabled: enabledInput.checked,
            hintSize: changes.hintSize.newValue
          }).settings.hintSize);
        }
      });
    }
  } catch (_) {
    // Live updates are best-effort; the page still reads and writes settings.
  }

  load();
})();
