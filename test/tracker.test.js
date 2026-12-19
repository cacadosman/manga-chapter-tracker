import { describe, it } from 'node:test';
import assert from 'node:assert';
import fs from 'fs';
import path from 'path';

const src = fs.readFileSync(path.join(import.meta.dirname, '..', 'src', 'content', 'tracker.js'), 'utf8');

function loadTracker(chrome) {
  let nextId = 1;
  const timers = new Map();

  function fakeSetTimeout(fn, ms) {
    const id = nextId++;
    timers.set(id, { fn, ms, type: 'timeout' });
    return id;
  }
  function fakeClearTimeout(id) { timers.delete(id); }
  function fakeSetInterval(fn, ms) {
    const id = nextId++;
    timers.set(id, { fn, ms, type: 'interval' });
    return id;
  }

  const location = { pathname: '/title/abc-some-manga/chapter/c9' };
  const window = {};
  const mod = { exports: {} };
  new Function(
    'window', 'document', 'location', 'chrome',
    'setTimeout', 'clearTimeout', 'setInterval', 'module',
    src
  )(window, {}, location, chrome, fakeSetTimeout, fakeClearTimeout, fakeSetInterval, mod);

  function pendingTimeouts() {
    return [...timers.values()].filter((t) => t.type === 'timeout');
  }
  function runTimeouts() {
    const entries = [...timers.entries()].filter(([, t]) => t.type === 'timeout');
    for (const [id, t] of entries) {
      timers.delete(id);
      t.fn();
    }
  }

  return { tracker: mod.exports.MangaChapterTracker, location, pendingTimeouts, runTimeouts };
}

const flush = async () => {
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
};

function makeChrome() {
  const sent = [];
  return {
    sent,
    chrome: {
      storage: {
        local: {
          async get() { return { tracker: { settings: { autoTrack: true } } }; },
        },
      },
      runtime: {
        async sendMessage(msg) { sent.push(msg); },
      },
    },
  };
}

describe('generic tracker retries', () => {
  it('retries when a reader page has not loaded its metadata yet', async () => {
    const { chrome, sent } = makeChrome();
    const { tracker, pendingTimeouts, runTimeouts } = loadTracker(chrome);

    let calls = 0;
    const adapter = {
      matchReader: () => true,
      extract: () => {
        calls++;
        if (calls < 3) return null;
        return {
          source: 'mangafire.to',
          sourceId: 'abc',
          chapterId: 'abc:c9',
          chapterNumber: 9,
          title: 'Some Manga',
          detectedAt: Date.now(),
        };
      },
    };

    tracker.run(adapter);

    // Initial 500ms delayed check.
    assert.strictEqual(pendingTimeouts().length, 1);
    runTimeouts();
    await flush();
    assert.strictEqual(calls, 1);
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(pendingTimeouts().length, 1, 'should schedule a retry');

    runTimeouts();
    await flush();
    assert.strictEqual(calls, 2);
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(pendingTimeouts().length, 1, 'should keep retrying');

    runTimeouts();
    await flush();
    assert.strictEqual(calls, 3);
    assert.strictEqual(sent.length, 1);
    assert.strictEqual(sent[0].type, 'SAVE_CHAPTER');
    assert.strictEqual(sent[0].data.chapterNumber, 9);
    assert.strictEqual(pendingTimeouts().length, 0, 'no retry after success');
  });

  it('does not retry on non-reader pages', async () => {
    const { chrome, sent } = makeChrome();
    const { tracker, pendingTimeouts, runTimeouts } = loadTracker(chrome);

    let calls = 0;
    const adapter = {
      matchReader: () => false,
      extract: () => { calls++; return null; },
    };

    tracker.run(adapter);
    runTimeouts();
    await flush();

    assert.strictEqual(calls, 1);
    assert.strictEqual(sent.length, 0);
    assert.strictEqual(pendingTimeouts().length, 0);
  });
});
