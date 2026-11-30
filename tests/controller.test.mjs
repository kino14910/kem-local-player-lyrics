import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLyricsController } from '../src/controller.ts';

const sample = (text = 'line') => ({
  version: 1,
  timed: true,
  offsetSeconds: 0,
  lines: [{ at: 0, text }, { at: 5, text: 'later' }],
});

function track(id) {
  return { id, title: id, artist: '', album: '', duration: 30, source: { id: `audio:${id}`, kind: 'audio' } };
}

function makePlayer() {
  let current = track('one');
  const seeks = [];
  return {
    seeks,
    setCurrent(value) {
      current = value;
    },
    async getClock() {
      return {
        sessionId: 's',
        trackId: current?.id ?? null,
        state: 'playing',
        positionSeconds: 1,
        anchorMonotonicMs: 0,
        rate: 1,
      };
    },
    async getCurrentTrack() {
      return current;
    },
    async seek(input) {
      seeks.push(input.seconds);
    },
  };
}

function makeLyrics(initial = sample()) {
  let resolver = async () => initial;
  const calls = [];
  return {
    calls,
    setResolver(fn) {
      resolver = fn;
    },
    async getForTrack(input) {
      calls.push(input.trackId);
      return resolver(input);
    },
  };
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test('reload resolves the current track and ticks from the player clock', async () => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  const captions = [];
  const controller = createLyricsController(player, lyrics, {
    tickMs: 10_000,
    caption: (text) => captions.push(text),
  });

  await controller.reload();
  assert.equal(controller.getState().status, 'ready');
  assert.equal(controller.getState().document.lines[0].text, 'line');
  assert.equal(controller.getState().position, 1);
  assert.equal(captions.at(-1), 'line');
  assert.deepEqual(lyrics.calls, ['one']);

  controller.dispose();
  assert.equal(captions.at(-1), null);
});

test('a stale lookup cannot overwrite a newer track', async () => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  let first;
  lyrics.setResolver(({ trackId }) => {
    if (trackId === 'one') return new Promise((resolve) => { first = resolve; });
    return Promise.resolve(sample('new song'));
  });
  const controller = createLyricsController(player, lyrics, { tickMs: 10_000 });

  controller.trackChanged(track('one'));
  await flush();
  controller.trackChanged(track('two'));
  await flush();
  assert.equal(controller.getState().track.id, 'two');

  first(sample('old song'));
  await flush();
  assert.equal(controller.getState().document.lines[0].text, 'new song');
  assert.deepEqual(lyrics.calls, ['one', 'two']);

  controller.dispose();
});

test('a pending initial reload loses to a track change', async () => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  lyrics.setResolver(({ trackId }) => sample(trackId));
  let resolveCurrent;
  player.getCurrentTrack = () => new Promise((resolve) => { resolveCurrent = resolve; });
  const controller = createLyricsController(player, lyrics, { tickMs: 10_000 });

  const reloading = controller.reload();
  controller.trackChanged(track('two'));
  await flush();
  resolveCurrent(track('one'));
  await reloading;
  await flush();

  assert.equal(controller.getState().track.id, 'two');
  assert.equal(controller.getState().document.lines[0].text, 'two');
  controller.dispose();
});

test('settings control the desktop caption and user offset moves the frame', async () => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  const captions = [];
  const controller = createLyricsController(player, lyrics, {
    tickMs: 10_000,
    caption: (text) => captions.push(text),
  });
  await controller.reload();

  controller.updateSettings({ offsetSeconds: 0, desktopCaption: false });
  assert.equal(captions.at(-1), null);
  controller.updateSettings({ offsetSeconds: 0, desktopCaption: true });
  assert.equal(captions.at(-1), 'line');

  controller.updateSettings({ offsetSeconds: -6, desktopCaption: true });
  assert.equal(controller.getState().frame.index, 1, 'a user offset immediately moves the active line');
  assert.equal(captions.at(-1), 'later');
  controller.updateSettings({ offsetSeconds: -1, desktopCaption: true });
  await controller.seekToLine(1);
  assert.deepEqual(player.seeks, [4], 'seek targets include both document and user offsets');
  controller.dispose();
});

test('NOT_FOUND clears the track and other failures surface as errors', async () => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  const controller = createLyricsController(player, lyrics, { tickMs: 10_000 });
  const failure = Object.assign(new Error('gone'), { code: 'NOT_FOUND' });
  lyrics.setResolver(() => Promise.reject(failure));
  await controller.reload();
  assert.equal(controller.getState().status, 'idle');
  assert.equal(controller.getState().track, null);

  lyrics.setResolver(() => Promise.reject(new Error('provider exploded')));
  await controller.reload();
  assert.equal(controller.getState().status, 'error');
  assert.equal(controller.getState().error, 'provider exploded');
  controller.dispose();
});

test('dispose stops ticks and drops listeners', async () => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  const captions = [];
  const controller = createLyricsController(player, lyrics, {
    tickMs: 10,
    caption: (text) => captions.push(text),
  });
  let notifications = 0;
  controller.subscribe(() => { notifications += 1; });
  await controller.reload();
  const seen = notifications;
  controller.dispose();
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(notifications, seen);
  assert.equal(captions.at(-1), null);
  assert.doesNotThrow(() => controller.dispose());
});
