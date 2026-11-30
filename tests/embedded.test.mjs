import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createEmbeddedLyricsReader,
  syltDocument,
  usltDocument,
} from '../src/lyrics/embedded.ts';
import { syltFrame, sourceApiFor, usltFrame, wavWithTags } from './fixture.mjs';

const handle = { id: 'audio:one', kind: 'audio' };

test('SYLT milliseconds become seconds with line and word timings', () => {
  const doc = syltDocument([{
    timeStampFormat: 2,
    syncText: [
      { text: 'second', timestamp: 2_500 },
      { text: 'first', timestamp: 1_000 },
      { text: '', timestamp: 3_000 },
      { text: 'no stamp' },
    ],
    language: 'zho',
  }]);
  assert.equal(doc.timed, true);
  assert.equal(doc.language, 'zho');
  assert.deepEqual(doc.lines, [
    { at: 1, end: 2.5, text: 'first', words: [{ at: 1, end: 2.5, text: 'first' }] },
    { at: 2.5, text: 'second', words: [{ at: 2.5, end: 2.5, text: 'second' }] },
  ]);
});

test('SYLT skips MPEG-frame timestamps and empty tags', () => {
  assert.equal(syltDocument([{
    timeStampFormat: 1,
    syncText: [{ text: 'x', timestamp: 10 }],
  }]), null);
  assert.equal(syltDocument([{ timeStampFormat: 2, syncText: [] }]), null);
  assert.equal(syltDocument(undefined), null);
  assert.equal(syltDocument([{ timeStampFormat: 2, syncText: [{ text: '  ', timestamp: 1 }] }]), null);
});

test('USLT stays untimed and keeps interior blank lines', () => {
  const doc = usltDocument([{ text: '\nfirst\n\nsecond \n\n', language: 'eng', timeStampFormat: 0, syncText: [] }]);
  assert.equal(doc.timed, false);
  assert.equal(doc.language, 'eng');
  assert.deepEqual(doc.lines, [
    { at: 0, text: 'first' },
    { at: 0, text: '' },
    { at: 0, text: 'second' },
  ]);
  assert.equal(usltDocument([{ text: '  \n ', timeStampFormat: 0, syncText: [] }]), null);
});

test('reads both embedded formats through an authorized source', async () => {
  const bytes = wavWithTags([
    syltFrame([['同步歌词', 1_000]]),
    usltFrame('第一行\n第二行'),
  ]);
  const reader = createEmbeddedLyricsReader(sourceApiFor(bytes));

  const embedded = await reader.read(handle);
  assert.equal(embedded.sylt.lines[0].text, '同步歌词');
  assert.equal(embedded.uslt.lines.length, 2);
  assert.equal(embedded.uslt.timed, false);

  // SYLT and USLT providers share one memoized read.
  assert.equal(await reader.read(handle), embedded);
  reader.clear();
});

test('unparseable audio means no embedded lyrics, not a crash', async () => {
  const reader = createEmbeddedLyricsReader(sourceApiFor(Uint8Array.of(1, 2, 3)));
  assert.deepEqual(await reader.read(handle), { sylt: null, uslt: null });
});
