import type { LyricsDocument } from '@kem/plugin-api';

/** `[mm:ss]`, `[mm:ss.xx]`, `[mm:ss.xxx]`; minutes may exceed 99 for long files. */
const STAMP = /\[(\d{1,3}):([0-5]\d)(?:[.:](\d{1,3}))?\]/g;
/** `[ar:...]`, `[ti:...]`, `[00:12]` handled elsewhere; this only matches tags. */
const META = /^\[[A-Za-z#][^:\]]*:[^\]]*\]$/;
const OFFSET = /^\[offset:\s*([+-]?\d+)\s*\]$/i;

/** Guard against pathological files; the service validator enforces the same cap. */
const MAX_LINES = 20_000;

/**
 * Parse an LRC file into the public document model.
 *
 * - Standard and enhanced timestamps are both accepted; several stamps on one
 *   line produce several entries.
 * - `[offset:±ms]` follows the LRC convention "positive shifts lyrics earlier",
 *   so it becomes a **negative** `offsetSeconds` under the shared
 *   `displayTime = at + offsetSeconds` rule.
 * - A file with timestamps yields `timed: true`; a file with only text yields
 *   `timed: false` (no invented timestamps).
 * - Metadata-only lines and stray blank rows are dropped. Malformed brackets
 *   that are not valid tags stay as plain text, and are ignored when the file
 *   also has timed lines.
 */
export function parseLrc(source: string): LyricsDocument | null {
  const rows = source.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
  const timed: { at: number; text: string }[] = [];
  const plain: string[] = [];
  let offsetSeconds = 0;

  for (const raw of rows) {
    const line = raw.trim();
    if (!line) continue;

    const offset = OFFSET.exec(line);
    if (offset) {
      const parsed = -Number(offset[1]) / 1000;
      if (Number.isFinite(parsed)) offsetSeconds = parsed;
      continue;
    }

    const stamps = [...line.matchAll(STAMP)];
    const text = line.replace(STAMP, '').trim();
    if (stamps.length) {
      for (const stamp of stamps) {
        const minutes = Number(stamp[1]);
        const seconds = Number(stamp[2]);
        const fraction = stamp[3] ? Number(`0.${stamp[3]}`) : 0;
        if (timed.length >= MAX_LINES) break;
        timed.push({ at: minutes * 60 + seconds + fraction, text });
      }
      continue;
    }

    if (META.test(line) || plain.length >= MAX_LINES) continue;
    plain.push(line);
  }

  if (timed.length) {
    // Stable sort: equal timestamps keep their file order, which is what a
    // "two lines at the same moment" file means.
    timed.sort((left, right) => left.at - right.at);
    return {
      version: 1,
      timed: true,
      lines: timed.map((entry) => ({ at: entry.at, text: entry.text })),
      offsetSeconds,
    };
  }

  if (!plain.length) return null;
  return {
    version: 1,
    timed: false,
    lines: plain.map((text) => ({ at: 0, text })),
    offsetSeconds: 0,
  };
}
