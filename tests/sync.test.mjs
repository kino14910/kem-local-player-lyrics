import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  activeText,
  extrapolate,
  frameAt,
  lineStart,
  NO_FRAME,
} from '../src/sync.ts';

const clock = (overrides = {}) => ({
  sessionId: 'session-1',
  trackId: 'one',
  state: 'playing',
  positionSeconds: 10,
  anchorMonotonicMs: 1_000,
  rate: 1,
  ...overrides,
});

const doc = (lines, offsetSeconds = 0) => ({
  version: 1,
  timed: true,
  lines,
  offsetSeconds,
});

test('extrapolates from the monotonic anchor while playing', () => {
  assert.equal(extrapolate(clock(), 2_000), 11);
  assert.equal(extrapolate(clock(), 500), 10, 'a backwards clock cannot rewind the song');
  assert.equal(extrapolate(clock({ rate: 0, state: 'paused' }), 60_000), 10);
  assert.equal(extrapolate(null, 60_000), 0);
});

test('locates lines, ends, words and duplicate timestamps', () => {
  const document = doc([
    { at: 0, end: 2, text: 'a' },
    { at: 2, end: 5, text: 'b', words: [{ at: 2, end: 3.5, text: 'b1' }, { at: 3.5, end: 5, text: 'b2' }] },
    { at: 5, text: 'c' },
    { at: 5, text: 'c again' },
  ]);

  assert.deepEqual(frameAt(document, 1), { index: 0, wordIndex: -1 });
  assert.equal(frameAt(document, 2.2).index, 1);
  assert.equal(frameAt(document, 2.2).wordIndex, 0);
  assert.equal(frameAt(document, 4).wordIndex, 1);
  assert.deepEqual(frameAt(document, 5), { index: 3, wordIndex: -1 }, 'duplicate times keep the last line');
  assert.deepEqual(frameAt(document, -1), NO_FRAME);
  assert.equal(frameAt(doc([{ at: 0, end: 1, text: 'a' }]), 5).index, -1, 'explicit end closes a line');
});

test('applies the document offset with displayTime = at + offsetSeconds', () => {
  const document = doc([{ at: 10, text: 'late' }], 2);
  assert.equal(frameAt(document, 11).index, -1);
  assert.equal(frameAt(document, 12).index, 0);
  assert.equal(lineStart(document, 0), 12);
  const early = doc([{ at: 10, text: 'early' }], -2);
  assert.equal(frameAt(early, 8).index, 0);
  assert.equal(lineStart(early, 0), 8);
  assert.equal(lineStart(document, 99), null);
  assert.equal(frameAt(document, 14, 2).index, 0, 'user offset adds to the document offset');
  assert.equal(frameAt(document, 13, 2).index, -1);
  assert.equal(lineStart(document, 0, 2), 14);
});

test('untimed documents have no timed frame, but still supply caption text', () => {
  const plain = { version: 1, timed: false, lines: [{ at: 0, text: 'plain text' }], offsetSeconds: 0 };
  assert.deepEqual(frameAt(plain, 10), NO_FRAME);
  assert.equal(activeText(plain, { index: 0, wordIndex: -1 }), 'plain text');
  assert.equal(activeText(doc([{ at: 0, text: ' ' }]), { index: 0, wordIndex: -1 }), null);
  assert.equal(activeText(null, NO_FRAME), null);
});
