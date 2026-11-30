import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDesktopCaption } from '../src/desktop-caption.ts';

const flush = () => new Promise((resolve) => setImmediate(resolve));

async function withBridge(t, open) {
  const events = [];
  const original = globalThis.window;
  globalThis.window = {
    kemDesktop: {
      contributions: {
        open,
        caption: async (scope, text) => events.push(['caption', scope, text]),
        close: async (scope) => events.push(['close', scope]),
      },
    },
  };
  t.after(() => {
    if (original === undefined) delete globalThis.window;
    else globalThis.window = original;
  });
  return events;
}

test('the caption scope buffers early text and closes exactly once', async (t) => {
  let release;
  const opening = new Promise((resolve) => { release = resolve; });
  const events = await withBridge(t, () => opening);
  const caption = openDesktopCaption();
  assert.ok(caption);

  caption.set('first line');
  release('lyrics-scope');
  await flush();
  assert.deepEqual(events, [['caption', 'lyrics-scope', 'first line']]);
  caption.set(null);
  await caption.close();
  await caption.close();
  caption.set('ignored after unload');
  assert.deepEqual(events.filter(([type]) => type === 'close'), [['close', 'lyrics-scope']]);
  assert.equal(
    events.filter(([type]) => type === 'caption').at(-1)[2],
    null,
    'a late update cannot reopen the overlay',
  );
});

test('unloading while the native scope is opening closes that scope late', async (t) => {
  let release;
  const events = await withBridge(t, () => new Promise((resolve) => { release = resolve; }));
  const caption = openDesktopCaption();
  const closing = caption.close();
  release('late-scope');
  await closing;
  assert.deepEqual(events, [['close', 'late-scope']]);
});

test('a failed native open never produces a usable caption sink', async (t) => {
  await withBridge(t, async () => { throw new Error('desktop unavailable'); });
  const caption = openDesktopCaption();
  caption.set('ignored');
  await caption.close();
});
