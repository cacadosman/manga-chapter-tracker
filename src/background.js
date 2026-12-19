import { MSG } from './shared/constants.js';
import * as storage from './shared/storage.js';
import * as jikan from './shared/jikan.js';
import { importFromMal } from './shared/mal-import.js';

async function refreshBadge() {
  const tracker = await storage.getState();
  const count = Object.keys(tracker.manga).length;
  try {
    await chrome.action.setBadgeText({ text: count > 0 ? String(count) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#6366f1' });
  } catch (e) {
    // action API unavailable in some contexts; ignore.
  }
}

// Fetch posters for newly imported entries without blocking the UI.
function enrichPosters(newKeys) {
  (async () => {
    for (const key of newKeys) {
      try {
        const tracker = await storage.getState();
        const entry = tracker.manga[key];
        if (!entry) continue;
        const result = await jikan.lookupByTitle(entry.title);
        if (result && !result.retry && result.poster) {
          await storage.setMalId(key, entry.malId, null, result.poster);
        } else if (result && !result.retry) {
          // No poster but query succeeded — mark as looked up.
          await storage.markLookedUp(key);
        }
      } catch (e) {}
    }
  })();
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (!msg || !msg.type) {
        sendResponse({ ok: false });
        return;
      }

      switch (msg.type) {
        case MSG.SAVE_CHAPTER: {
          const { isNew, entry } = await storage.saveChapter(msg.data);
          await refreshBadge();
          sendResponse({ ok: true });
          // Enrich new entries: look up a missing MAL ID by title, or fetch a
          // missing poster by MAL ID (e.g. MangaFire supplies the ID but no cover).
          if (isNew && entry.malLookedUp !== true && (!entry.malId || !entry.poster)) {
            const tracker = await storage.getState();
            const lookupEnabled = tracker.settings.lookupMalIds !== false;
            if (lookupEnabled) {
              try {
                if (entry.malId) {
                  const result = await jikan.lookupById(entry.malId);
                  if (result && !result.retry) {
                    if (result.poster) {
                      await storage.setMalId(entry.key, entry.malId, entry.malUrl || result.malUrl, result.poster);
                    } else {
                      await storage.markLookedUp(entry.key);
                    }
                  }
                  // Rate limited/unavailable: leave malLookedUp=false for retry.
                } else {
                  const result = await jikan.lookupByTitle(entry.title);
                  if (result && !result.retry && result.malId) {
                    await storage.setMalId(entry.key, result.malId, result.malUrl, result.poster);
                  } else if (result && result.retry) {
                    // Rate limited; leave malLookedUp=false for retry next time.
                  } else {
                    await storage.markLookedUp(entry.key);
                  }
                }
              } catch (e) {
                // Jikan unavailable; leave malLookedUp=false for retry next time.
              }
            }
          }
          break;
        }
        case MSG.GET_STATE:
          sendResponse({ ok: true, tracker: await storage.getState() });
          break;
        case MSG.SET_CHAPTER:
          await storage.setChapter(msg.key, msg.chapterNumber);
          sendResponse({ ok: true });
          break;
        case MSG.SET_MAL_ID:
          await storage.setMalId(msg.key, msg.malId, msg.malUrl);
          sendResponse({ ok: true });
          break;
        case MSG.IMPORT_MAL:
          if (!msg.entries || !Array.isArray(msg.entries)) {
            sendResponse({ ok: false, error: 'invalid_entries' });
          } else {
            const stats = await importFromMal(msg.entries);
            await refreshBadge();
            sendResponse({ ok: true, stats });

            // Fire-and-forget poster enrichment for new entries.
            // Don't block the import — popup gets instant feedback.
            const tracker = await storage.getState();
            const lookupEnabled = tracker.settings.lookupMalIds !== false;
            if (lookupEnabled && stats.newKeys.length > 0) {
              enrichPosters(stats.newKeys);
            }
          }
          break;
        case MSG.DELETE_MANGA:
          await storage.deleteManga(msg.key);
          await refreshBadge();
          sendResponse({ ok: true });
          break;
        case MSG.CLEAR_ALL:
          await storage.clearAll();
          await refreshBadge();
          sendResponse({ ok: true });
          break;
        case MSG.SET_SETTING:
          await storage.setSetting(msg.key, msg.value);
          sendResponse({ ok: true });
          break;
        case MSG.REPLACE_STATE:
          await storage.replaceState(msg.tracker);
          await refreshBadge();
          sendResponse({ ok: true });
          break;
        default:
          sendResponse({ ok: false, error: 'unknown_type' });
      }
    } catch (e) {
      sendResponse({ ok: false, error: String((e && e.message) || e) });
    }
  })();
  return true; // keep the message channel open for async sendResponse
});

chrome.runtime.onInstalled.addListener(async () => {
  await refreshBadge();
});
