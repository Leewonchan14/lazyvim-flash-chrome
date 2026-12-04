'use strict';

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
  if (command !== 'toggle-enabled') return;
  toggleEnabled().catch(() => {});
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
