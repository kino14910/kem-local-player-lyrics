import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDesktopLyricsApi } from '../src/desktop-lyrics.ts';
import { openDesktopCaption } from '../src/desktop-caption.ts';

const tick = () => new Promise(setImmediate);

function fixture({ initialEnabled = true, available = true, persist, set } = {}) {
  let enabled = true;
  const saved = [];
  const writes = [];
  const controller = {
    getState: () => ({
      settings: {
        offsetSeconds: 0,
        desktopCaption: enabled,
        lineMode: 'single',
        captionLayout: 'center',
        dimNextLine: true,
        shrinkNextLine: true,
      },
      track: { id: 'one', title: 'One' },
      document: { lines: [{ text: 'active lyric' }] },
      frame: { index: 0, wordIndex: -1 },
    }),
    setDesktopCaption(value) { enabled = value; },
  };
  const caption = available ? openDesktopCaption({
    async openCaption() {
      return {
        async set(text) {
          writes.push(text);
          await set?.(text);
        },
        async close() {},
      };
    },
  }) : null;
  const api = createDesktopLyricsApi({
    controller, caption, initialEnabled,
    async persist(value) {
      await persist?.(value);
      saved.push(value);
    },
  });
  return { api, controller, caption, saved, writes };
}

test('all entries observe one state, and repeated sets are side-effect free', async () => {
  const { api, controller, saved } = fixture();
  const states = [];
  const enabled = [];
  api.onStateChange((state) => states.push(state));
  api.onEnabledChange((value) => enabled.push(value));
  assert.equal(api.getEnabled(), true);
  await api.setEnabled(false);
  await api.setEnabled(false);
  assert.deepEqual(saved, [false]);
  assert.deepEqual(enabled, [false]);
  assert.deepEqual(states, [{ available: true, enabled: false }]);
  assert.equal(controller.getState().settings.desktopCaption, false);
  api.dispose();
});

test('failed persistence rolls back the preview and leaves the switch off', async () => {
  const { api, writes } = fixture({ initialEnabled: false, persist() { throw new Error('write failed'); } });
  await assert.rejects(api.setEnabled(true), /write failed/);
  await tick();
  assert.deepEqual(writes, ['active lyric', null]);
  assert.equal(api.getEnabled(), false);
  api.dispose();
});

test('unavailable captions never initialize on or accept enable', async () => {
  const { api, saved } = fixture({ available: false });
  assert.deepEqual(api.getState(), { available: false, enabled: false });
  await assert.rejects(api.setEnabled(true), /不可用/);
  assert.deepEqual(saved, []);
  api.dispose();
});

test('the first native render must succeed before persisting enable', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { api, saved, writes } = fixture({ initialEnabled: false, set() { throw new Error('window failed'); } });
  await assert.rejects(api.setEnabled(true), /window failed/);
  assert.deepEqual(saved, []);
  assert.deepEqual(writes, ['active lyric']);
  assert.deepEqual(api.getState(), { available: false, enabled: false });
  api.dispose();
});

test('rapid toggles are serialized in call order', async () => {
  const waiting = [];
  const { api, saved } = fixture({ persist: () => new Promise((resolve) => waiting.push(resolve)) });
  const first = api.toggle();
  const second = api.toggle();
  await tick();
  waiting.shift()();
  await tick();
  waiting.shift()();
  await Promise.all([first, second]);
  assert.deepEqual(saved, [false, true]);
  assert.equal(api.getEnabled(), true);
  api.dispose();
});

test('unloading releases listeners and rejects further control', async () => {
  const { api } = fixture();
  api.dispose();
  assert.equal(api.isAvailable(), false);
  assert.throws(() => api.onEnabledChange(() => {}), /已卸载/);
  assert.throws(() => api.onStateChange(() => {}), /已卸载/);
  await assert.rejects(api.setEnabled(false), /已卸载/);
  await assert.rejects(api.toggle(), /已卸载/);
});
