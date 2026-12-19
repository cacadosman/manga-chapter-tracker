// Generic content tracker. Loaded first in the manifest content_scripts js
// array. Exposes window.MangaChapterTracker.run(adapter) which the site-
// specific adapter file (loaded after this) invokes.
(() => {
  'use strict';

  const RETRY_DELAY = 500;
  const MAX_RETRIES = 30;

  window.MangaChapterTracker = {
    run(adapter) {
      let lastPath = location.pathname;
      let timer = null;
      let retryTimer = null;
      let retryCount = 0;
      let lastKey = '';

      function clearRetry() {
        if (retryTimer) {
          clearTimeout(retryTimer);
          retryTimer = null;
        }
        retryCount = 0;
      }

      function scheduleRetry() {
        if (retryTimer) return;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          saveIfNeeded();
        }, RETRY_DELAY);
      }

      async function saveIfNeeded() {
        try {
          const { tracker } = await chrome.storage.local.get('tracker');
          const autoTrack = tracker && tracker.settings ? tracker.settings.autoTrack : true;
          if (autoTrack === false) {
            retryCount = 0;
            return;
          }

          const info = adapter.extract();
          if (!info) {
            // Reader pages may render their metadata asynchronously (SPA).
            // Retry for a bounded time while the path matches a reader route.
            if (adapter.matchReader(location.pathname) && retryCount < MAX_RETRIES) {
              retryCount++;
              scheduleRetry();
            } else {
              retryCount = 0;
            }
            return;
          }
          retryCount = 0;

          const key = info.source + '|' + info.sourceId + '|' + info.chapterId;
          if (key === lastKey) return;
          lastKey = key;

          await chrome.runtime.sendMessage({ type: 'SAVE_CHAPTER', data: info });
        } catch (e) {
          // Service worker may be starting up; ignore.
        }
      }

      function onChanged() {
        clearTimeout(timer);
        clearRetry();
        timer = setTimeout(saveIfNeeded, 300);
      }

      // SPA navigation detection: content scripts cannot reliably monkey-patch
      // history.pushState, so we poll location.pathname instead.
      setInterval(() => {
        if (location.pathname !== lastPath) {
          lastPath = location.pathname;
          onChanged();
        }
      }, 700);

      setTimeout(saveIfNeeded, 500);
    },
  };

  // Node.js test exports (module is undefined in browser === no-op).
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { MangaChapterTracker: window.MangaChapterTracker };
  }
})();
