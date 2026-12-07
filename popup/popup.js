(() => {
  'use strict';

  const checkbox = document.getElementById('enabled');
  const status = document.getElementById('status');
  const hint = document.getElementById('hint');
  const optionsButton = document.getElementById('options');
  let available = false;

  const isMac = /Mac|iPhone|iPad/.test(navigator.userAgentData?.platform || navigator.platform || '');
  if (hint) hint.textContent = isMac ? 'Toggle: ⌥⇧L · Flash: ⌥F' : 'Toggle: Alt+Shift+L · Flash: Alt+F';

  function setStatus(enabled, message) {
    checkbox.checked = enabled;
    checkbox.disabled = !available;
    status.textContent = message ||
      (enabled ? 'ON · Enabled on all pages' : 'OFF · Disabled on all pages');
    status.classList.toggle('on', enabled);
    status.classList.toggle('off', !enabled);
  }

  function storage() {
    try {
      if (typeof chrome === 'undefined' || !chrome.storage?.sync) return null;
      return chrome.storage.sync;
    } catch (_) {
      return null;
    }
  }

  const sync = storage();
  if (chrome.storage?.onChanged) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync' || !changes.enabled) return;
      setStatus(changes.enabled.newValue !== false);
    });
  }
  if (!sync) {
    setStatus(true, 'Extension storage unavailable');
  } else {
    available = true;
    try {
      sync.get({ enabled: true }, result => {
        if (chrome.runtime?.lastError) {
          available = false;
          setStatus(true, 'Could not read setting');
          return;
        }
        setStatus(result?.enabled !== false);
      });
    } catch (_) {
      available = false;
      setStatus(true, 'Could not read setting');
    }
  }

  checkbox.addEventListener('change', () => {
    if (!sync || !available) return;
    const enabled = checkbox.checked;
    try {
      sync.set({ enabled }, () => {
        if (chrome.runtime?.lastError) {
          setStatus(!enabled, 'Could not save setting');
          return;
        }
        setStatus(enabled);
      });
    } catch (_) {
      setStatus(!enabled, 'Could not save setting');
    }
  });

  optionsButton?.addEventListener('click', () => {
    try {
      chrome.runtime.openOptionsPage();
    } catch (_) {
      // The frame may not expose the options API; closing still dismisses the popup.
    }
    window.close();
  });
})();
