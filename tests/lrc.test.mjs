import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseLrc } from '../src/lyrics/lrc.ts';

test('parses standard and enhanced LRC timestamps', () => {
  const doc = parseLrc('[00:01.00]first\r\n[00:02.123]second\n[01:03]third');
  assert.equal(doc.timed, true);
  assert.deepEqual(doc.lines, [
    { at: 1, text: 'first' },
    { at: 2.123, text: 'second' },
    { at: 63, text: 'third' },
  ]);
});

test('several stamps on one line produce several entries and sort stably', () => {
  const doc = parseLrc('[00:03.00][00:01.00]shared\n[00:01.00]second at same time');
  assert.deepEqual(doc.lines, [
    { at: 1, text: 'shared' },
    { at: 1, text: 'second at same time' },
    { at: 3, text: 'shared' },
  ]);
});

test('offset uses the shared display-time rule and may be negative', () => {
  assert.equal(parseLrc('[offset:+1500]\n[00:01.00]line').offsetSeconds, -1.5);
  assert.equal(parseLrc('[offset:-500]\n[00:01.00]line').offsetSeconds, 0.5);
  assert.equal(parseLrc('[offset:not-a-number]\n[00:01.00]line').offsetSeconds, 0);
});

test('metadata, BOM, blank rows and invalid stamps do not become lyrics', () => {
  const source =
    '\uFEFF[ar:Artist]\n[ti:Title]\n[al:Album]\n[by:Someone]\n[length:03:00]\n' +
    '\n[99:99]invalid\n[ab:cd]tag\n[00:00.50]♪\n[00:01.00]\n';
  const doc = parseLrc(source);
  assert.deepEqual(doc.lines, [
    { at: 0.5, text: '♪' },
    { at: 1, text: '' },
  ]);
  assert.equal(doc.timed, true);
});

test('handles all newline styles', () => {
  assert.deepEqual(parseLrc('[00:00.10]a\r[00:01.10]b\r\n[00:02.10]c').lines, [
    { at: 0.1, text: 'a' },
    { at: 1.1, text: 'b' },
    { at: 2.1, text: 'c' },
  ]);
});

test('plain text becomes untimed lyrics without invented timestamps', () => {
  const doc = parseLrc('just words\n\nmore words');
  assert.equal(doc.timed, false);
  assert.deepEqual(doc.lines, [
    { at: 0, text: 'just words' },
    { at: 0, text: 'more words' },
  ]);
  assert.equal(doc.offsetSeconds, 0);
});

test('empty or metadata-only files return null', () => {
  assert.equal(parseLrc(''), null);
  assert.equal(parseLrc('\n\n'), null);
  assert.equal(parseLrc('[ar:Artist]\n[ti:Title]'), null);
});

test('caps pathological line counts', () => {
  const rows = Array.from({ length: 20_005 }, (_, index) => `[00:${String(index % 60).padStart(2, '0')}.00]x`);
  const doc = parseLrc(rows.join('\n'));
  assert.equal(doc.lines.length, 20_000);
});

test('caps untimed lyrics and ignores a nonfinite document offset', () => {
  assert.equal(parseLrc('text\n'.repeat(20_001)).lines.length, 20_000);
  const document = parseLrc(`[offset:${'9'.repeat(400)}]\n[00:01]valid lyric`);
  assert.equal(document.offsetSeconds, 0);
  assert.equal(document.lines[0].text, 'valid lyric');
});
