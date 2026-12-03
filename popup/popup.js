(() => {
  'use strict';

  const checkbox = document.getElementById('enabled');
  const status = document.getElementById('status');
  let available = false;

  function setStatus(enabled, message) {
    checkbox.checked = enabled;
    checkbox.disabled = !available;
    status.textContent = message || (enabled ? 'Enabled on all pages' : 'Disabled on all pages');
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
})();
