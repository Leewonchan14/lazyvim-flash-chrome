'use strict';

function badgeTitle(enabled) {
  return 'LazyVim Flash — ' + (enabled ? 'ON' : 'OFF') + ' · Alt+Shift+L toggle · Alt+F flash';
}

function updateBadge(enabled) {
  const on = enabled !== false;
  try {
    chrome.action.setBadgeText({ text: on ? 'ON' : 'OFF' }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {
    // The action API may be unavailable in stripped-down contexts.
  }
  try {
    chrome.action.setBadgeBackgroundColor({ color: on ? '#1f883d' : '#6e7781' }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {
    // The action API may be unavailable in stripped-down contexts.
  }
  try {
    chrome.action.setTitle({ title: badgeTitle(on) }, () => {
      void chrome.runtime.lastError;
    });
  } catch (_) {
    // The action API may be unavailable in stripped-down contexts.
  }
}

function syncBadge() {
  try {
    chrome.storage.sync.get({ enabled: true }, result => {
      if (chrome.runtime.lastError) {
        updateBadge(true);
        return;
      }
      updateBadge(result?.enabled !== false);
    });
  } catch (_) {
    updateBadge(true);
  }
}

function flashAnywhere() {
  try {
    chrome.storage.sync.set({ enabled: true }, () => {
      void chrome.runtime.lastError;
      try {
        chrome.tabs.query({ active: true, lastFocusedWindow: true }, tabs => {
          void chrome.runtime.lastError;
          const tab = tabs?.[0];
          if (!tab?.id) return;
          try {
            chrome.tabs.sendMessage(tab.id, { type: 'vimflash:flash' }, () => {
              void chrome.runtime.lastError;
            });
          } catch (_) {
            // The tab may have no content script (e.g. a chrome:// page).
          }
        });
      } catch (_) {
        // The tab APIs may be unavailable in stripped-down contexts.
      }
    });
  } catch (_) {
    // Storage is unavailable; the page-level Alt+F path still works.
  }
}

function toggleEnabled() {
  return new Promise(resolve => {
    try {
      chrome.storage.sync.get({ enabled: true }, result => {
        if (chrome.runtime.lastError) {
          resolve(true);
          return;
        }
        const next = result?.enabled === false;
        try {
          chrome.storage.sync.set({ enabled: next }, () => {
            if (chrome.runtime.lastError) {
              resolve(true);
              return;
            }
            resolve(next);
          });
        } catch (_) {
          resolve(true);
        }
      });
    } catch (_) {
      resolve(true);
    }
  });
}

chrome.commands.onCommand.addListener(command => {
  if (command === 'toggle-enabled') {
    toggleEnabled().catch(() => {});
    return;
  }
  if (command === 'flash-anywhere') flashAnywhere();
});

syncBadge();
chrome.runtime.onInstalled.addListener(() => syncBadge());
chrome.runtime.onStartup.addListener(() => syncBadge());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync' || !changes.enabled) return;
  updateBadge(changes.enabled.newValue !== false);
});

function openOptionsPage() {
  return new Promise(resolve => {
    try {
      if (typeof chrome.runtime.openOptionsPage !== 'function') {
        resolve(false);
        return;
      }
      chrome.runtime.openOptionsPage(() => {
        const failed = Boolean(chrome.runtime.lastError);
        resolve(!failed);
      });
    } catch (_) {
      resolve(false);
    }
  });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'vimflash:options') {
    openOptionsPage().then(opened => {
      try {
        sendResponse({ ok: opened });
      } catch (_) {
        // The sender may have closed before the response was delivered.
      }
    });
    return true;
  }
  if (message?.type !== 'vimflash:toggle') return;
  toggleEnabled().then(enabled => {
    try {
      sendResponse({ ok: true, enabled });
    } catch (_) {
      // The sender may have closed before the response was delivered.
    }
  }, () => {
    try {
      sendResponse({ ok: false, enabled: true });
    } catch (_) {
      // The sender may have closed before the response was delivered.
    }
  });
  return true;
});
