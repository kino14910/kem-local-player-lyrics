import type { LyricsDocument, PlaybackClock } from '@kem/plugin-api';

/** Monotonic clock matching the player's `anchorMonotonicMs`. */
export function monotonicNow(): number {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/**
 * Position at `now`, derived from one clock sample:
 * `positionSeconds + (now - anchorMonotonicMs) / 1000 * rate`.
 *
 * UI animation loops call this between clock refreshes; the playback clock is
 * never simulated by a local timer.
 */
export function extrapolate(clock: PlaybackClock | null, now = monotonicNow()): number {
  if (!clock) return 0;
  if (clock.rate === 0) return clock.positionSeconds;
  const elapsed = Math.max(0, (now - clock.anchorMonotonicMs) / 1000);
  return Math.max(0, clock.positionSeconds + elapsed * clock.rate);
}

export interface LyricFrame {
  /** Active line index, `-1` when nothing is active. */
  readonly index: number;
  /** Active word index inside the line, `-1` when the line has no word timings. */
  readonly wordIndex: number;
}

export const NO_FRAME: LyricFrame = Object.freeze({ index: -1, wordIndex: -1 });

/**
 * Locate the line and word that a playback position belongs to.
 *
 * `document.offsetSeconds` follows the shared rule
 * `displayTime = line.at + offsetSeconds`, so a positive offset delays every
 * line by that many seconds. Duplicate timestamps resolve to the **last**
 * matching line, which is how "two lines at once" files are read everywhere.
 * A line with an explicit `end` disappears once the position passes it; lines
 * without one stay until the next line starts.
 */
export function frameAt(
  document: LyricsDocument | null,
  positionSeconds: number,
  userOffsetSeconds = 0,
): LyricFrame {
  if (!document || !document.timed || !document.lines.length) return NO_FRAME;
  if (!Number.isFinite(positionSeconds) || !Number.isFinite(userOffsetSeconds)) return NO_FRAME;

  const position = positionSeconds - document.offsetSeconds - userOffsetSeconds;
  const lines = document.lines;

  let low = 0;
  let high = lines.length - 1;
  let index = -1;
  while (low <= high) {
    const middle = (low + high) >> 1;
    if (lines[middle].at <= position) {
      index = middle;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  if (index < 0) return NO_FRAME;

  const line = lines[index];
  if (line.end !== undefined && position > line.end) return NO_FRAME;

  let wordIndex = -1;
  const words = line.words;
  if (words?.length) {
    let left = 0;
    let right = words.length - 1;
    while (left <= right) {
      const middle = (left + right) >> 1;
      if (words[middle].at <= position) {
        wordIndex = middle;
        left = middle + 1;
      } else {
        right = middle - 1;
      }
    }
  }
  return { index, wordIndex };
}

/** Text shown outside the lyrics page (desktop caption), `null` when unknown. */
export function activeText(document: LyricsDocument | null, frame: LyricFrame): string | null {
  if (!document || frame.index < 0) return null;
  const text = document.lines[frame.index]?.text?.trim();
  return text ? text : null;
}

/** Seek target for a line, clamped into the track by the caller. */
export function lineStart(
  document: LyricsDocument,
  index: number,
  userOffsetSeconds = 0,
): number | null {
  const line = document.lines[index];
  if (!line || !Number.isFinite(userOffsetSeconds)) return null;
  return Math.max(0, line.at + document.offsetSeconds + userOffsetSeconds);
}
