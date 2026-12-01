import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openDesktopCaption } from '../src/desktop-caption.ts';

const flush = () => new Promise(setImmediate);

function desktop(open) {
  const events = [];
  return {
    events,
    async openCaption() {
      await open?.();
      return {
        async set(text) { events.push(['caption', text]); },
        async close() { events.push(['close']); },
      };
    },
  };
}

test('coalesces early caption text, clips to the native limit and closes once', async () => {
  let release;
  const sdk = desktop(() => new Promise((resolve) => { release = resolve; }));
  const caption = openDesktopCaption(sdk);
  caption.set('stale');
  caption.set('first line');
  await flush();
  release();
  await flush();
  assert.deepEqual(sdk.events, [['caption', 'first line']]);
  await caption.write('x'.repeat(2047) + '🐱');
  assert.equal(sdk.events.at(-1)[1], 'x'.repeat(2047));
  await caption.write(null);
  await caption.close();
  await caption.close();
  caption.set('ignored after unload');
  assert.deepEqual(sdk.events.slice(-2), [['caption', null], ['close']]);
});

test('clips structured caption lines to the native limit', async () => {
  const sdk = desktop();
  const caption = openDesktopCaption(sdk);
  const long = 'x'.repeat(2047) + '🐱';
  await caption.write({
    layout: 'split',
    lines: [{ text: 'current' }, { text: long, dim: true }],
  });
  const written = sdk.events.at(-1)[1];
  assert.equal(written.layout, 'split');
  assert.deepEqual(written.lines[0], { text: 'current' });
  assert.deepEqual(written.lines[1], { text: 'x'.repeat(2047), dim: true });
  await caption.close();
});

test('unloading while the native scope is opening closes that scope late', async () => {
  let release;
  const sdk = desktop(() => new Promise((resolve) => { release = resolve; }));
  const caption = openDesktopCaption(sdk);
  caption.set('ignored');
  await flush();
  const closing = caption.close();
  release();
  await closing;
  assert.deepEqual(sdk.events, [['close']]);
});

test('open failure rejects writes and never exposes an available sink', async () => {
  const caption = openDesktopCaption(desktop(() => { throw new Error('desktop unavailable'); }));
  await assert.rejects(caption.write('line'), /desktop unavailable/);
  assert.equal(caption.isAvailable(), false);
  await caption.close();
});

test('native write failure releases the caption handle exactly once', async () => {
  let closed = 0;
  const caption = openDesktopCaption({
    async openCaption() {
      return {
        async set() { throw new Error('window failed'); },
        async close() { closed++; },
      };
    },
  });
  await assert.rejects(caption.write('first lyric'), /window failed/);
  assert.equal(caption.isAvailable(), false);
  await caption.close();
  assert.equal(closed, 1);
});

test('overlay actions reach listeners until the sink unloads', async () => {
  let emit;
  let stopped = 0;
  const caption = openDesktopCaption({
    async openCaption() {
      return {
        async set() {},
        async close() {},
        onAction(listener) {
          emit = listener;
          return () => { stopped++; };
        },
      };
    },
  });
  await caption.write('line');
  const actions = [];
  const off = caption.onAction((action) => actions.push(action));
  emit({ type: 'line-mode', dual: true });
  emit({ type: 'layout', layout: 'split' });
  assert.deepEqual(actions, [
    { type: 'line-mode', dual: true },
    { type: 'layout', layout: 'split' },
  ]);
  off();
  emit({ type: 'close' });
  assert.equal(actions.length, 2);
  await caption.close();
  assert.equal(stopped, 1);
});
