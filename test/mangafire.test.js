import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert';
import { JSDOM } from 'jsdom';
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'sites', 'mangafire.js'), 'utf8');

function loadAdapter(pagePath, { docTitle = '', body = '', syncData = null } = {}) {
  const syncScript = syncData === null
    ? ''
    : `<script type="application/json" id="syncData">${typeof syncData === 'string' ? syncData : JSON.stringify(syncData)}</script>`;
  const html = `<!DOCTYPE html><html><head><title>${docTitle}</title></head><body>
    <div id="app-root">${body}</div>${syncScript}
  </body></html>`;
  const dom = new JSDOM(html, { url: `https://mangafire.to${pagePath}` });
  const w = dom.window;
  w.MangaChapterTracker = { run() {} };

  const mod = { exports: {} };
  new Function('window', 'document', 'location', 'module', src)(w, w.document, w.location, mod);
  return mod.exports;
}

const onePieceSync = {
  page: 'chapter',
  number: 1190,
  name: 'One Piece',
  manga_id: 'dkw',
  mal_id: '13',
  anilist_id: '30013',
  base_url: 'https://mangafire.to',
  manga_url: 'https://mangafire.to/title/dkw-one-piece',
  selector_position: '#mal-sync',
  next_chapter_url: 'https://mangafire.to/title/dkw-one-piece/chapter/mk019kj',
  next_volume_url: '',
};

describe('mangafire adapter', () => {
  let mod;

  beforeEach(() => {
    mod = loadAdapter('/title/dkw-one-piece/chapter/z544x7x', {
      docTitle: 'One Piece - Chapter 1190',
      syncData: onePieceSync,
    });
  });

  describe('CHAPTER_RE', () => {
    const matches = [
      '/title/dkw-one-piece/chapter/z544x7x',
      '/title/qm65-yuyushikii/chapter/62omn9',
      '/title/abc-some-manga/chapter/c9/',
      '/title/xxx/chapter/123',
    ];
    for (const p of matches) {
      it(`matches ${p}`, () => {
        assert.ok(mod.CHAPTER_RE.test(p));
      });
    }
    const nonMatches = [
      '/title/dkw-one-piece',
      '/title/dkw-one-piece/volume/v1',
      '/title/abc-my-manga/12345',
      '/read/one-piece.1n2k/en/chapter-1',
      '/home',
    ];
    for (const p of nonMatches) {
      it(`rejects ${p}`, () => {
        assert.strictEqual(mod.CHAPTER_RE.test(p), false);
      });
    }
  });

  describe('parseSegment', () => {
    it('dash-separated: dkw-one-piece → sourceId=dkw slug=one-piece', () => {
      assert.deepStrictEqual(mod.parseSegment('dkw-one-piece'), { sourceId: 'dkw', slug: 'one-piece' });
    });
    it('dot-separated: one-piece.1n2k → sourceId=1n2k slug=one-piece', () => {
      assert.deepStrictEqual(mod.parseSegment('one-piece.1n2k'), { sourceId: '1n2k', slug: 'one-piece' });
    });
    it('no separator: abc → sourceId=abc slug=abc', () => {
      assert.deepStrictEqual(mod.parseSegment('abc'), { sourceId: 'abc', slug: 'abc' });
    });
  });

  describe('parseChapterNumber', () => {
    it('parses numbers and numeric strings', () => {
      assert.strictEqual(mod.parseChapterNumber(1190), 1190);
      assert.strictEqual(mod.parseChapterNumber('11.25'), 11.25);
      assert.strictEqual(mod.parseChapterNumber(15.5), 15.5);
    });
    it('returns null for invalid values', () => {
      assert.strictEqual(mod.parseChapterNumber(null), null);
      assert.strictEqual(mod.parseChapterNumber(''), null);
      assert.strictEqual(mod.parseChapterNumber('abc'), null);
    });
  });

  describe('parseMalId', () => {
    it('parses positive numeric IDs', () => {
      assert.strictEqual(mod.parseMalId('13'), 13);
      assert.strictEqual(mod.parseMalId(186597), 186597);
    });
    it('returns null for blank/invalid IDs', () => {
      assert.strictEqual(mod.parseMalId(''), null);
      assert.strictEqual(mod.parseMalId(null), null);
      assert.strictEqual(mod.parseMalId('0'), null);
      assert.strictEqual(mod.parseMalId('abc'), null);
    });
  });

  describe('readSyncData', () => {
    it('parses syncData JSON', () => {
      const data = mod.readSyncData();
      assert.ok(data);
      assert.strictEqual(data.page, 'chapter');
      assert.strictEqual(data.number, 1190);
    });
    it('returns null for invalid JSON', () => {
      const m = loadAdapter('/title/a-b/chapter/c1', { syncData: '{not json' });
      assert.strictEqual(m.readSyncData(), null);
    });
    it('returns null when missing', () => {
      const m = loadAdapter('/title/a-b/chapter/c1');
      assert.strictEqual(m.readSyncData(), null);
    });
  });

  describe('titleFromDocTitle', () => {
    it('parses " - Chapter N" format', () => {
      const m = loadAdapter('/title/dkw-one-piece/chapter/c1', { docTitle: 'My Manga - Chapter 15' });
      assert.strictEqual(m.titleFromDocTitle(), 'My Manga');
    });
    it('parses " · Ch.N" format', () => {
      const m = loadAdapter('/title/dkw-one-piece/chapter/c1', { docTitle: 'My Manga \u00b7 Ch.1' });
      assert.strictEqual(m.titleFromDocTitle(), 'My Manga');
    });
    it('returns null for unrecognized format', () => {
      const m = loadAdapter('/title/dkw-one-piece/chapter/c1', { docTitle: 'MangaFire - Read Manga Online Free' });
      assert.strictEqual(m.titleFromDocTitle(), null);
    });
  });

  describe('chapterFromDocTitle / chapterFromDOM', () => {
    it('extracts chapter number from document title', () => {
      const m = loadAdapter('/title/a-b/chapter/c1', { docTitle: 'My Manga - Chapter 15.5' });
      assert.strictEqual(m.chapterFromDocTitle(), 15.5);
    });
    it('extracts chapter number from reader nav text', () => {
      const m = loadAdapter('/title/a-b/chapter/c1', {
        body: '<button class="reader-nav__chapter">Ch. 1190/ 1201</button>',
      });
      assert.strictEqual(m.chapterFromDOM(), 1190);
    });
    it('extracts chapter number from reader surface aria-label', () => {
      const m = loadAdapter('/title/a-b/chapter/c1', {
        body: '<main class="reader-surface" aria-label="One Piece, chapter 1190"></main>',
      });
      assert.strictEqual(m.chapterFromDOM(), 1190);
    });
  });

  describe('adapter.extract()', () => {
    it('extracts chapter info from #syncData', () => {
      const info = mod.mangafireAdapter.extract();
      assert.ok(info);
      assert.strictEqual(info.source, 'mangafire.to');
      assert.strictEqual(info.sourceId, 'dkw');
      assert.strictEqual(info.title, 'One Piece');
      assert.strictEqual(info.chapterId, 'dkw:z544x7x');
      assert.strictEqual(info.chapterNumber, 1190);
      assert.strictEqual(info.chapterNumberStr, '1190');
      assert.strictEqual(info.malId, 13);
      assert.strictEqual(info.malUrl, 'https://myanimelist.net/manga/13/');
      assert.strictEqual(info.mangaUrl, '/title/dkw-one-piece');
      assert.strictEqual(info.poster, null);
      assert.ok(info.detectedAt > 0);
    });

    it('handles decimal chapter numbers and missing MAL ID', () => {
      const m = loadAdapter('/title/abc-gachiakuta/chapter/c9', {
        docTitle: 'Gachiakuta - Chapter 11.25',
        syncData: { page: 'chapter', number: 11.25, name: 'Gachiakuta', manga_id: 'abc', mal_id: '' },
      });
      const info = m.mangafireAdapter.extract();
      assert.ok(info);
      assert.strictEqual(info.sourceId, 'abc');
      assert.strictEqual(info.chapterId, 'abc:c9');
      assert.strictEqual(info.chapterNumber, 11.25);
      assert.strictEqual(info.chapterNumberStr, '11.25');
      assert.strictEqual(info.malId, null);
      assert.strictEqual(info.malUrl, null);
    });

    it('falls back to title from doc title or slug when sync name is empty', () => {
      const byDoc = loadAdapter('/title/abc-some-manga/chapter/c9', {
        docTitle: 'Some Manga - Chapter 3',
        syncData: { page: 'chapter', number: 3, name: '', manga_id: 'abc', mal_id: '' },
      });
      assert.strictEqual(byDoc.mangafireAdapter.extract().title, 'Some Manga');

      const bySlug = loadAdapter('/title/abc-some-manga/chapter/c9', {
        docTitle: 'MangaFire - Read Manga Online Free',
        syncData: { page: 'chapter', number: 3, name: '', manga_id: 'abc', mal_id: '' },
      });
      assert.strictEqual(bySlug.mangafireAdapter.extract().title, 'Some Manga');
    });

    it('returns null while chapter data has not loaded yet', () => {
      const m = loadAdapter('/title/abc-some-manga/chapter/c9', {
        docTitle: 'MangaFire - Read Manga Online Free',
      });
      assert.strictEqual(m.mangafireAdapter.extract(), null);
    });

    it('ignores stale syncData from another title', () => {
      const m = loadAdapter('/title/abc-some-manga/chapter/c9', {
        syncData: { page: 'chapter', number: 1, name: 'Other', manga_id: 'zzz', mal_id: '' },
      });
      assert.strictEqual(m.mangafireAdapter.extract(), null);
    });

    it('waits when syncData is an overview blob and reader is not rendered yet', () => {
      const m = loadAdapter('/title/abc-some-manga/chapter/c9', {
        syncData: { page: 'overview', name: 'Some Manga', manga_id: 'abc', mal_id: '' },
      });
      assert.strictEqual(m.mangafireAdapter.extract(), null);
    });

    it('falls back to loaded reader DOM when #syncData is absent', () => {
      const m = loadAdapter('/title/abc-my-manga/chapter/c9', {
        docTitle: 'My Manga - Chapter 15',
        body: '<main class="reader-surface" aria-label="My Manga, chapter 15"><button class="reader-nav__chapter">Ch. 15/ 20</button></main>',
      });
      const info = m.mangafireAdapter.extract();
      assert.ok(info);
      assert.strictEqual(info.sourceId, 'abc');
      assert.strictEqual(info.title, 'My Manga');
      assert.strictEqual(info.chapterId, 'abc:c9');
      assert.strictEqual(info.chapterNumber, 15);
      assert.strictEqual(info.chapterNumberStr, '15');
      assert.strictEqual(info.malId, null);
    });

    it('uses reader nav chapter number when doc title has none', () => {
      const m = loadAdapter('/title/abc-my-manga/chapter/c9', {
        docTitle: 'My Manga',
        body: '<div class="reader-nav__chapter">Ch. 7/ 20</div>',
      });
      const info = m.mangafireAdapter.extract();
      assert.ok(info);
      assert.strictEqual(info.title, 'My Manga');
      assert.strictEqual(info.chapterNumber, 7);
    });

    it('returns null on non-reader pages', () => {
      assert.strictEqual(loadAdapter('/title/dkw-one-piece').mangafireAdapter.extract(), null);
      assert.strictEqual(loadAdapter('/title/dkw-one-piece/volume/v1').mangafireAdapter.extract(), null);
      assert.strictEqual(loadAdapter('/home').mangafireAdapter.extract(), null);
    });
  });
});
