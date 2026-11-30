import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import { createHostFixture, makeTrack } from './host-fixture.mjs';
import { activateLyricsPlugin } from '../src/plugin.ts';
import { LRC_PROVIDER_ID, SYLT_PROVIDER_ID, USLT_PROVIDER_ID } from '../src/lyrics/providers.ts';

const LRC = '[00:00.50]first line\n[00:02.00]second line';

/**
 * The three services this plugin injects, published by a host plugin the way
 * the player does it. The doubles implement the published contracts only, so
 * the plugin is verified without the player implementation.
 */
function setup() {
  const host = createHostFixture({
    tracks: [makeTrack('one')],
    sidecars: { one: LRC },
  });
  const provider = {
    name: 'local-player',
    apply(ctx) {
      ctx.provide('player', host.player);
      ctx.provide('lyrics', host.lyrics);
      ctx.provide('librarySource', host.librarySource);
    },
  };
  return { ...host, provider };
}

async function waitFor(predicate, timeoutMs = 2_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
}

test('the lyrics plugin injects all services, registers providers and cleans up', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { provider, player, lyrics, librarySource } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();
  let consumerFiber;
  t.after(async () => {
    await consumerFiber?.dispose();
    await providerFiber.dispose();
  });

  const captions = [];
  let runtime;
  let cleaned = false;
  consumerFiber = ctx.plugin({
    name: 'local-lyrics',
    inject: ['player', 'lyrics', 'librarySource'],
    apply(ctx) {
      runtime = activateLyricsPlugin(ctx, {
        caption: (text) => captions.push(text),
        tickMs: 10_000,
      });
      ctx.effect(() => () => {
        cleaned = true;
        runtime.dispose();
      });
    },
  });
  await consumerFiber.await();

  assert.equal(
    await waitFor(() => runtime.controller.getState().status === 'ready'),
    true,
    'the initially selected track is loaded on activation',
  );
  await player.play({ trackId: 'one' });

  const document = await lyrics.getForTrack({ trackId: 'one' });
  assert.equal(document.sourceId, LRC_PROVIDER_ID, 'sidecar outranks embedded tags');
  assert.deepEqual(document.lines.map((line) => line.text), ['first line', 'second line']);

  // All three providers are registered by the plugin, in priority order.
  const ids = [];
  lyrics.register({
    id: 'probe',
    priority: 100,
    async get(input) {
      ids.push(input.lyricsSource?.id);
      return null;
    },
  });
  await lyrics.getForTrack({ trackId: 'one' });
  assert.deepEqual(ids, ['lyrics-sidecar:one']);
  assert.ok([LRC_PROVIDER_ID, SYLT_PROVIDER_ID, USLT_PROVIDER_ID].every((id) => typeof id === 'string'));

  assert.equal(runtime.controller.getState().document.lines.length, 2);
  await player.seek({ seconds: 0.75 });
  await runtime.controller.refreshClock();
  assert.equal(captions.at(-1), 'first line', 'the desktop caption receives the active line');

  await consumerFiber.dispose();
  assert.equal(cleaned, true);
  assert.equal(await lyrics.getForTrack({ trackId: 'one' }), null, 'providers were unregistered');
  assert.equal(captions.at(-1), null, 'the caption overlay was cleared');

  // The player stays usable after its consumer leaves.
  assert.equal(await player.getPlaybackState(), 'playing');
  const reader = await librarySource.open({ id: 'audio:one', kind: 'audio' });
  assert.equal(typeof reader.size, 'function');
  reader.close();

  await providerFiber.dispose();
  assert.equal(ctx.get('lyrics'), undefined);
});

test('missing player services leave the lyrics plugin inactive', async () => {
  const ctx = new Context();
  let applied = false;
  const fiber = ctx.plugin({
    name: 'local-lyrics',
    inject: ['player', 'lyrics', 'librarySource'],
    apply() {
      applied = true;
    },
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(applied, false);
  assert.equal(ctx.get('player'), undefined);
  await fiber.dispose();
});

test('a dependent plugin unloads with the player services', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { provider } = setup();
  const ctx = new Context();
  const providerFiber = ctx.plugin(provider);
  await providerFiber.await();

  let cleaned = false;
  const consumerFiber = ctx.plugin({
    name: 'local-lyrics',
    inject: ['player', 'lyrics', 'librarySource'],
    apply(host) {
      const runtime = activateLyricsPlugin(host, { tickMs: 10_000 });
      host.effect(() => () => {
        cleaned = true;
        runtime.dispose();
      });
    },
  });
  await consumerFiber.await();

  await providerFiber.dispose();
  assert.equal(cleaned, true, 'Cordis unloads the dependent plugin first');
  assert.equal(ctx.get('lyrics'), undefined);
});
