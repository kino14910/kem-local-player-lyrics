import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Context } from '@deepseek-ai/cordis';
import {
  createClientHostFixture,
  createFooterActionsFixture,
  createHostFixture,
  makeTrack,
  provideClientHost,
} from './host-fixture.mjs';

const { default: plugin } = await import(new URL('../dist/client.js', import.meta.url));

function provide(ctx, services) {
  return ctx.plugin({
    apply(child) {
      for (const [key, value] of Object.entries(services)) child.provide(key, value);
    },
  });
}

async function until(check) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  assert.ok(check(), 'expected service lifecycle to settle');
}

function fixture(t, options) {
  const ctx = new Context();
  t.after(() => ctx.fiber.dispose());
  const ui = createClientHostFixture(options);
  const host = ctx.plugin({ apply: (child) => provideClientHost(child, ui.services) });
  return { ctx, ui, host };
}

const track = makeTrack('one');
const firstText = 'sidecar line';
const secondText = 'replacement line';

function playerWithSidecar(text) {
  return createHostFixture({ tracks: [track], sidecars: { one: `[00:00.00]${text}` } });
}

test('the built client follows required services and hot-swaps optional services', async (t) => {
  const { ctx, ui, host } = fixture(t);
  await host.await();
  const consumer = ctx.plugin(plugin);
  await consumer.await();
  assert.equal(ui.entries.nav, null);
  assert.equal(ui.entries.footer, null);
  assert.equal(ui.opened, 0);

  const firstSource = playerWithSidecar(firstText);
  const { player, lyrics } = firstSource;
  const core = provide(ctx, { player, lyrics });
  await core.await();
  await consumer.await();
  assert.equal(ui.entries.nav, null, 'no navRail entry is registered');
  assert.equal(ui.entries.footer, null, 'no footer surface is registered');
  assert.equal(ui.entries.tray.checked, true);
  assert.equal(ui.entries.binding.get(), true);
  assert.equal(await lyrics.getForTrack({ trackId: track.id }), null);

  // The two optional facilities can arrive independently of the playback APIs.
  const firstFooter = createFooterActionsFixture();
  const firstFooterFiber = provide(ctx, { footerActions: firstFooter.api });
  await until(() => firstFooter.current?.pressed === true);
  const firstSourceFiber = provide(ctx, { librarySource: firstSource.librarySource });
  await until(() => ui.captions.at(-1) === firstText);

  await ui.entries.binding.set(false);
  assert.deepEqual(ui.saved.at(-1), ['local-lyrics.desktopCaption', false]);
  assert.equal(firstFooter.current.pressed, false);
  assert.equal(ui.entries.tray.checked, false);
  await firstFooterFiber.dispose();
  assert.equal(firstFooter.current, null);
  await ui.entries.tray.onSelect();
  assert.equal(ui.entries.binding.get(), true);
  const secondFooter = createFooterActionsFixture();
  await provide(ctx, { footerActions: secondFooter.api }).await();
  await until(() => secondFooter.current?.pressed === true);

  ui.setSnapshot(20);
  await until(() => ui.captions.at(-1) === null);
  assert.equal(ui.entries.binding.get(), true, 'snapshot updates the offset without overwriting the live toggle');
  ui.setSnapshot(0);
  await until(() => ui.captions.at(-1) === firstText);

  // Display preferences arrive through the same runtime snapshot and apply
  // without restarting the client or the caption scope.
  ui.setSnapshot(0, {
    'local-lyrics.lineMode': '双行',
    'local-lyrics.captionLayout': '左右分离',
  });
  await until(() => {
    const last = ui.captions.at(-1);
    return typeof last === 'object' && last !== null && last.layout === 'split';
  });
  assert.deepEqual(ui.captions.at(-1), {
    dual: true,
    layout: 'split',
    lines: [{ text: firstText }],
  });
  ui.setSnapshot(0);
  await until(() => ui.captions.at(-1) === firstText);

  await firstSourceFiber.dispose();
  assert.equal(await lyrics.getForTrack({ trackId: track.id }), null);
  const secondSource = playerWithSidecar(secondText);
  await provide(ctx, { librarySource: secondSource.librarySource }).await();
  await until(() => ui.captions.at(-1) === secondText);

  await core.dispose();
  assert.deepEqual(Object.values(ui.entries), [null, null, null, null]);
  assert.equal(secondFooter.current, null);
  assert.equal(ui.subscriptions, 0);
  assert.equal(ui.opened, 1);
  assert.equal(ui.closed, 1);

  const replacement = playerWithSidecar(secondText);
  await provide(ctx, { player: replacement.player, lyrics: replacement.lyrics }).await();
  await consumer.await();
  await until(() => ui.opened === 2 && secondFooter.current?.pressed === true);
  await consumer.dispose();
  assert.equal(ui.closed, 2);
});

test('overlay controls update, persist and close the desktop lyrics', async (t) => {
  const { ctx, ui, host } = fixture(t);
  const { player, lyrics, librarySource } = playerWithSidecar(firstText);
  await host.await();
  await provide(ctx, { player, lyrics, librarySource }).await();
  const consumer = ctx.plugin(plugin);
  await consumer.await();
  await until(() => ui.captions.at(-1) === firstText);
  await until(() => ui.captionListeners > 0);

  ui.emitCaptionAction({ type: 'line-mode', dual: true });
  assert.deepEqual(ui.saved.at(-1), ['local-lyrics.lineMode', '双行']);
  await until(() => {
    const last = ui.captions.at(-1);
    return typeof last === 'object' && last !== null && last.dual === true;
  });

  ui.emitCaptionAction({ type: 'layout', layout: 'right' });
  assert.deepEqual(ui.saved.at(-1), ['local-lyrics.captionLayout', '右对齐']);
  await until(() => {
    const last = ui.captions.at(-1);
    return typeof last === 'object' && last !== null && last.layout === 'right';
  });

  ui.emitCaptionAction({ type: 'close' });
  await until(() => ui.captions.at(-1) === null);
  assert.deepEqual(ui.saved.at(-1), ['local-lyrics.desktopCaption', false]);
  assert.equal(ui.entries.tray.checked, false);
  assert.equal(ui.entries.binding.get(), false);
});

test('a client activation failure releases earlier contributions, snapshot listeners and caption', async (t) => {
  const { ctx, ui, host } = fixture(t, { rejectBinding: true });
  const { player, lyrics } = playerWithSidecar(firstText);
  await host.await();
  await provide(ctx, { player, lyrics }).await();
  const fiber = ctx.plugin(plugin);
  try {
    await assert.rejects(fiber.await(), /binding failed/);
  } finally {
    // The KEM reconciler disposes the failed client Fiber.
    await fiber.dispose();
  }
  assert.deepEqual(Object.values(ui.entries), [null, null, null, null]);
  assert.equal(ui.subscriptions, 0);
  assert.equal(ui.opened, ui.closed);
  assert.equal(await lyrics.getForTrack({ trackId: track.id }), null);
});

test('an authorized reader that opens after librarySource unload is immediately closed', async (t) => {
  const { ctx, ui, host } = fixture(t, { initialEnabled: false });
  const { player, lyrics } = playerWithSidecar(firstText);
  await host.await();
  await provide(ctx, { player, lyrics }).await();
  const consumer = ctx.plugin(plugin);
  await consumer.await();

  const pending = [];
  let closed = 0;
  const source = provide(ctx, {
    librarySource: {
      open() {
        return new Promise((resolve) => pending.push(resolve));
      },
    },
  });
  await until(() => pending.length > 0);
  await source.dispose();
  for (const resolve of pending) {
    resolve({
      size() { assert.fail('a late reader must not be used'); },
      close() { closed++; },
    });
  }
  await until(() => closed === pending.length);
  assert.equal(await lyrics.getForTrack({ trackId: track.id }), null);
  assert.ok(ui.entries.binding, 'the lyrics client keeps running');
});

test('a failed optional Provider batch rolls back and a replacement source can attach', async (t) => {
  const { ctx, ui, host } = fixture(t);
  const { player, lyrics, librarySource } = playerWithSidecar(firstText);
  await host.await();
  await provide(ctx, { player, lyrics }).await();
  const conflicting = lyrics.register({
    id: 'local-lyrics.sylt',
    priority: 0,
    async get() { return null; },
  });
  const consumer = ctx.plugin(plugin);
  await consumer.await();
  const warnings = t.mock.method(console, 'warn', () => {});
  const source = provide(ctx, { librarySource });
  await until(() => warnings.mock.calls.some(({ arguments: args }) => args[0] === '无法注册本地歌词 Provider'));
  assert.equal(await lyrics.getForTrack({ trackId: track.id }), null, 'the earlier LRC registration was rolled back');
  assert.ok(ui.entries.binding);

  await source.dispose();
  conflicting();
  await provide(ctx, { librarySource }).await();
  await until(() => ui.captions.at(-1) === firstText);
});
