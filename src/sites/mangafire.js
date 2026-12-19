// MangaFire.to site adapter. Loaded after src/content/tracker.js in the manifest.
// Registers itself with the generic tracker via window.MangaChapterTracker.
(() => {
  'use strict';

  // Current reader URL: /title/{titleKey}/chapter/{chapterId}
  // chapterId is a short alphanumeric code (e.g. "z544x7x").
  const CHAPTER_RE = /^\/title\/([^/]+)\/chapter\/([^/?#]+)\/?$/;

  const SOURCE = 'mangafire.to';

  // Convert a slug segment to a human-readable title.
  // "one-piece" -> "One Piece", "convenience-store-worker" -> "Convenience Store Worker"
  function titleFromSlug(slug) {
    return slug
      .split('-')
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }

  // Extract sourceId from a manga segment.
  // Pattern 1 (dot-separated): "one-piece.1n2k"  -> sourceId = "1n2k", slug = "one-piece"
  // Pattern 2 (dash-separated): "e07wg-convenience-store-worker" -> sourceId = "e07wg", slug = "convenience-store-worker"
  function parseSegment(mangaSegment) {
    if (mangaSegment.includes('.')) {
      const dotIdx = mangaSegment.lastIndexOf('.');
      return { sourceId: mangaSegment.slice(dotIdx + 1), slug: mangaSegment.slice(0, dotIdx) };
    }
    const dashIdx = mangaSegment.indexOf('-');
    if (dashIdx > 0) {
      return { sourceId: mangaSegment.slice(0, dashIdx), slug: mangaSegment.slice(dashIdx + 1) };
    }
    return { sourceId: mangaSegment, slug: mangaSegment };
  }

  function parseChapterNumber(value) {
    if (value == null) return null;
    if (typeof value === 'number') return isFinite(value) ? value : null;
    const match = String(value).match(/^(?:\d+(?:\.\d+)?|\.\d+)/);
    if (!match) return null;
    const number = parseFloat(match[0]);
    return isFinite(number) ? number : null;
  }

  function chapterNumberFromText(text) {
    const match = String(text || '').match(/(?:chapter|ch\.?|episode|ep\.?)\s*([0-9]+(?:\.[0-9]+)?)/i);
    return match ? parseChapterNumber(match[1]) : null;
  }

  // Fallback title from document.title.
  // Supports both the legacy "Title · Ch.N" form and the current
  // "Title - Chapter N" form.
  function titleFromDocTitle() {
    const t = (document.title || '').trim();
    const match = t.match(/^(.*?)\s+(?:-|·)\s*(?:chapter|ch\.?|episode|ep\.?)\s*[0-9]+(?:\.[0-9]+)?(?:\s.*)?$/i);
    return match && match[1].trim() ? match[1].trim() : null;
  }

  function chapterFromDocTitle() {
    return chapterNumberFromText(document.title || '');
  }

  // The new reader renders chapter information into a #syncData JSON script
  // for MAL-Sync integration. It is updated on SPA navigation after the
  // chapter data loads.
  //
  // Shape:
  // { page: "chapter", number: 1190, name: "One Piece", manga_id: "dkw",
  //   mal_id: "13", anilist_id: "30013", base_url, manga_url,
  //   next_chapter_url, next_volume_url }
  function readSyncData() {
    try {
      const el = document.getElementById('syncData');
      if (!el || !el.textContent) return null;
      const data = JSON.parse(el.textContent);
      return data && typeof data === 'object' ? data : null;
    } catch (e) {
      return null;
    }
  }

  function parseMalId(value) {
    if (value == null || value === '') return null;
    const id = parseInt(String(value), 10);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  // Reader markup only exists once the chapter data has finished loading.
  // Used as a readiness signal and as a fallback when #syncData is absent.
  function isReaderLoaded() {
    try {
      return !!document.querySelector('.reader-surface, .reader-nav__chapter, .reader-end__title');
    } catch (e) {
      return false;
    }
  }

  function chapterFromDOM() {
    try {
      const nodes = document.querySelectorAll('.reader-nav__chapter, .reader-end__title, .reader-surface');
      for (const node of nodes) {
        const aria = node.getAttribute ? (node.getAttribute('aria-label') || '') : '';
        const text = (aria ? aria + ' ' : '') + (node.textContent || '');
        const number = chapterNumberFromText(text);
        if (number != null) return number;
      }
    } catch (e) {}
    return null;
  }

  function chapterNumberString(number) {
    return number == null ? '0' : String(number);
  }

  const mangafireAdapter = {
    source: SOURCE,

    matchReader(pathname) {
      return CHAPTER_RE.test(pathname);
    },

    extract() {
      const m = location.pathname.match(CHAPTER_RE);
      if (!m) return null;

      const titleKey = m[1];
      const chapterCode = m[2];
      const { sourceId, slug } = parseSegment(titleKey);

      const sync = readSyncData();
      const syncIsChapter = !!(sync && sync.page === 'chapter');
      const syncMismatch = !!(sync && sync.manga_id && String(sync.manga_id) !== sourceId);

      // A syncData blob from another title/route means the SPA is mid-
      // transition; wait until the new chapter has loaded.
      if (syncMismatch) return null;
      if (sync && !syncIsChapter && !isReaderLoaded()) return null;

      let title;
      let chapterNumber;
      let chapterNumberStr;
      let malId = null;
      let malUrl = null;

      if (syncIsChapter) {
        const number = parseChapterNumber(sync.number);
        chapterNumber = number ?? chapterFromDocTitle() ?? chapterFromDOM() ?? 0;
        chapterNumberStr = number != null ? String(number) : chapterNumberString(chapterNumber);
        title = (typeof sync.name === 'string' && sync.name.trim())
          || titleFromDocTitle()
          || titleFromSlug(slug);
        malId = parseMalId(sync.mal_id);
        if (malId) malUrl = 'https://myanimelist.net/manga/' + malId + '/';
      } else {
        // No usable syncData yet. Only fall back if the reader DOM has
        // actually rendered; otherwise return null so the tracker retries.
        if (!isReaderLoaded()) return null;
        chapterNumber = chapterFromDocTitle() ?? chapterFromDOM() ?? 0;
        chapterNumberStr = chapterNumberString(chapterNumber);
        title = titleFromDocTitle() || titleFromSlug(slug);
      }

      return {
        source: SOURCE,
        sourceId,
        title,
        chapterId: sourceId + ':' + chapterCode,
        chapterNumber,
        chapterNumberStr,
        malId,
        malUrl,
        poster: null,
        mangaUrl: '/title/' + titleKey,
        detectedAt: Date.now(),
      };
    },
  };

  window.MangaChapterTracker.run(mangafireAdapter);

  // Node.js test exports (module is undefined in browser === no-op).
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
      CHAPTER_RE,
      parseSegment,
      parseChapterNumber,
      parseMalId,
      titleFromSlug,
      titleFromDocTitle,
      chapterFromDocTitle,
      chapterFromDOM,
      readSyncData,
      isReaderLoaded,
      mangafireAdapter,
    };
  }
})();
