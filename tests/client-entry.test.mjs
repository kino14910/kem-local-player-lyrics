import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHostFixture, makeTrack } from './host-fixture.mjs';

const entry = new URL('../dist/client.js', import.meta.url);

test('the built client registers and releases its nav page, footer and caption scope', async (t) => {
  const host = createHostFixture({
    tracks: [makeTrack('one')],
    sidecars: { one: '[00:00.00]sidecar line' },
  });

  const effects = [];
  const removals = [];
  const captions = [];
  let nav;
  let footer;
  const ctx = {
    player: host.player,
    lyrics: host.lyrics,
    librarySource: host.librarySource,
    effect(setup) {
      effects.push(setup());
      return async () => {};
    },
    navRail: {
      add(item) {
        nav = item;
        return async () => removals.push('nav');
      },
    },
    surfaces: {
      register(name, id, component) {
        footer = { name, id, component };
        return async () => removals.push('footer');
      },
    },
  };

  const originalWindow = globalThis.window;
  globalThis.window = {
    kemDesktop: {
      contributions: {
        open: async () => 'lyrics-scope',
        caption: async (_scope, text) => captions.push(text),
        close: async () => removals.push('caption'),
      },
    },
  };
  t.after(async () => {
    if (originalWindow === undefined) delete globalThis.window;
    else globalThis.window = originalWindow;
  });

  const { default: plugin } = await import(entry.href);
  assert.deepEqual(plugin.inject, ['navRail', 'surfaces', 'player', 'lyrics', 'librarySource']);
  await plugin.apply(ctx);

  assert.equal(nav.id, 'local-lyrics');
  assert.equal(typeof nav.view, 'function');
  assert.deepEqual({ name: footer.name, id: footer.id }, { name: 'footer', id: 'local-lyrics' });
  assert.equal((await host.lyrics.getForTrack({ trackId: 'one' })).lines[0].text, 'sidecar line');

  // Cordis runs disposers in reverse registration order.
  for (const cleanup of [...effects].reverse()) await cleanup();
  assert.deepEqual(new Set(removals), new Set(['nav', 'footer', 'caption']));
  assert.equal(await host.lyrics.getForTrack({ trackId: 'one' }), null, 'providers unregistered');
  assert.equal(captions.at(-1), null, 'the overlay is cleared before its scope closes');
});
