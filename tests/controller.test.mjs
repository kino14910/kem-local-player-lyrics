import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createLyricsController, DEFAULT_LYRICS_SETTINGS } from '../src/controller.ts';

const settings = (overrides = {}) => ({ ...DEFAULT_LYRICS_SETTINGS, ...overrides });

const sample = (text = 'line') => ({
  version: 1,
  timed: true,
  offsetSeconds: 0,
  lines: [{ at: 0, text }, { at: 5, text: 'later' }],
});

const threeLines = () => ({
  version: 1,
  timed: true,
  offsetSeconds: 0,
  lines: [
    { at: 0, text: 'first' },
    { at: 5, text: 'middle' },
    { at: 10, text: 'last' },
  ],
});

function track(id) {
  return { id, title: id, artist: '', album: '', duration: 30, source: { id: `audio:${id}`, kind: 'audio' } };
}

function makePlayer() {
  let current = track('one');
  let position = 1;
  const seeks = [];
  return {
    seeks,
    setCurrent(value) {
      current = value;
    },
    setPosition(value) {
      position = value;
    },
    async getClock() {
      return {
        sessionId: 's',
        trackId: current?.id ?? null,
        state: 'playing',
        positionSeconds: position,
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

function withCaption(player, lyrics) {
  const captions = [];
  const controller = createLyricsController(player, lyrics, {
    tickMs: 10_000,
    caption: (content) => captions.push(content),
  });
  return { controller, captions };
}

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

  controller.setDesktopCaption(false);
  assert.equal(captions.at(-1), null);
  controller.setDesktopCaption(true);
  assert.equal(captions.at(-1), 'line');

  controller.updateSettings(settings({ offsetSeconds: -6 }));
  assert.equal(controller.getState().frame.index, 1, 'a user offset immediately moves the active line');
  assert.equal(captions.at(-1), 'later');
  controller.updateSettings(settings({ offsetSeconds: -1 }));
  await controller.seekToLine(1);
  assert.deepEqual(player.seeks, [4], 'seek targets include both document and user offsets');
  controller.dispose();
});

test('single mode keeps the original one-line caption', async (t) => {
  const { controller, captions } = withCaption(makePlayer(), makeLyrics());
  t.after(controller.dispose);
  await controller.reload();
  assert.equal(captions.at(-1), 'line');
});

test('single mode honors left and right alignment', async (t) => {
  const { controller, captions } = withCaption(makePlayer(), makeLyrics());
  t.after(controller.dispose);
  await controller.reload();
  controller.updateSettings(settings({ captionLayout: 'left' }));
  assert.deepEqual(captions.at(-1), {
    dual: false,
    layout: 'left',
    lines: [{ text: 'line' }],
  });
  controller.updateSettings(settings({ captionLayout: 'split' }));
  assert.equal(captions.at(-1), 'line');
});

test('dual mode pairs the current line with the next one', async (t) => {
  const player = makePlayer();
  const { controller, captions } = withCaption(player, makeLyrics(threeLines()));
  t.after(controller.dispose);
  await controller.reload();

  controller.updateSettings(settings({ lineMode: 'dual' }));
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'center',
    lines: [{ text: 'first' }, { text: 'middle', dim: true, smaller: true }],
  });

  player.setPosition(6);
  await controller.refreshClock();
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'center',
    lines: [{ text: 'middle' }, { text: 'last', dim: true, smaller: true }],
  });

  // The last line keeps the previous pair instead of leaving an empty row,
  // repeating the current line or looping back to the first line.
  player.setPosition(11);
  await controller.refreshClock();
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'center',
    lines: [
      { text: 'middle', dim: true, smaller: true },
      { text: 'last' },
    ],
  });
});

test('dual mode layout and next-line styles apply immediately', async (t) => {
  const { controller, captions } = withCaption(makePlayer(), makeLyrics(threeLines()));
  t.after(controller.dispose);
  await controller.reload();

  controller.updateSettings(settings({ lineMode: 'dual', captionLayout: 'split' }));
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'split',
    lines: [{ text: 'first' }, { text: 'middle', dim: true, smaller: true }],
  });

  controller.updateSettings(settings({
    lineMode: 'dual',
    captionLayout: 'left',
    dimNextLine: false,
    shrinkNextLine: false,
  }));
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'left',
    lines: [{ text: 'first' }, { text: 'middle' }],
  });

  controller.updateSettings(settings({ lineMode: 'single' }));
  assert.equal(captions.at(-1), 'first');
});

test('dual mode shows the track title when the song has no lyrics', async (t) => {
  const lyrics = makeLyrics();
  lyrics.setResolver(async () => null);
  const { controller, captions } = withCaption(makePlayer(), lyrics);
  t.after(controller.dispose);
  await controller.reload();
  assert.equal(controller.getState().status, 'empty');

  controller.updateSettings(settings({ lineMode: 'dual', captionLayout: 'right' }));
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'right',
    lines: [{ text: 'one' }],
  });
});

test('dual mode shows a single row for a one-line document', async (t) => {
  const { controller, captions } = withCaption(
    makePlayer(),
    makeLyrics({ version: 1, timed: true, offsetSeconds: 0, lines: [{ at: 0, text: 'only' }] }),
  );
  t.after(controller.dispose);
  controller.updateSettings(settings({ lineMode: 'dual' }));
  await controller.reload();
  assert.deepEqual(captions.at(-1), {
    dual: true,
    layout: 'center',
    lines: [{ text: 'only' }],
  });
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

test('a repeat event for the current track does not invalidate its pending document', async (t) => {
  const player = makePlayer();
  const lyrics = makeLyrics();
  let resolve;
  lyrics.setResolver(() => new Promise((answer) => { resolve = answer; }));
  const controller = createLyricsController(player, lyrics, { tickMs: 10_000 });
  t.after(controller.dispose);
  const request = controller.reload();
  await flush();
  controller.trackChanged({ ...track('one'), title: 'updated title' });
  resolve(sample());
  await request;
  assert.equal(controller.getState().status, 'ready');
  assert.equal(controller.getState().track.title, 'updated title');
  assert.deepEqual(lyrics.calls, ['one']);
});

test('the offset updates the active line immediately with desktop captions disabled', async (t) => {
  const controller = createLyricsController(makePlayer(), makeLyrics(), { tickMs: 10_000 });
  t.after(controller.dispose);
  await controller.reload();
  controller.setDesktopCaption(false);
  controller.updateOffset(-6);
  assert.equal(controller.getState().frame.index, 1);
});
