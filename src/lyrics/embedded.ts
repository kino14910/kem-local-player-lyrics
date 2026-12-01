import { parseBlob, type ILyricsTag } from 'music-metadata';
import type {
  LibrarySourceApi,
  LyricsDocument,
  TrackSourceHandle,
} from '@kem/plugin-api';

/**
 * Embedded tags live at the start of MP3/FLAC files; reading a bounded prefix
 * keeps a 60 MB album track out of memory.
 */
export const MAX_AUDIO_METADATA_BYTES = 4 * 1024 * 1024;
const CHUNK_BYTES = 64 * 1024;
const MAX_MEMO = 32;
const MAX_LINES = 20_000;

export interface EmbeddedLyrics {
  readonly sylt: LyricsDocument | null;
  readonly uslt: LyricsDocument | null;
}

export interface EmbeddedLyricsReader {
  read(handle: TrackSourceHandle): Promise<EmbeddedLyrics>;
  clear(): void;
}

function mergeChunks(chunks: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const merged = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

/**
 * Read ID3/Vorbis lyrics through the authorized source handle.
 *
 * Results are memoized per handle id so the SYLT and USLT providers never read
 * the same file twice. A handle id is stable only while the track is unchanged,
 * which is exactly the lifetime of the cache entry.
 */
export function createEmbeddedLyricsReader(librarySource: LibrarySourceApi): EmbeddedLyricsReader {
  const memo = new Map<string, Promise<EmbeddedLyrics>>();

  return {
    read(handle) {
      const pending = memo.get(handle.id);
      if (pending) return pending;
      const task = readOnce(librarySource, handle).catch((error: unknown) => {
        if (memo.get(handle.id) === task) memo.delete(handle.id);
        throw error;
      });
      memo.set(handle.id, task);
      if (memo.size > MAX_MEMO) memo.delete(memo.keys().next().value!);
      return task;
    },
    clear() {
      memo.clear();
    },
  };
}

async function readOnce(
  librarySource: LibrarySourceApi,
  handle: TrackSourceHandle,
): Promise<EmbeddedLyrics> {
  const reader = await librarySource.open(handle);
  try {
    const size = await reader.size();
    const end = Math.min(size, MAX_AUDIO_METADATA_BYTES);
    const chunks: Uint8Array[] = [];
    let offset = 0;
    while (offset < end) {
      const chunk = await reader.read(offset, Math.min(CHUNK_BYTES, end - offset));
      if (!chunk.byteLength) break;
      chunks.push(chunk);
      offset += chunk.byteLength;
    }
    let tags: readonly ILyricsTag[] | undefined;
    try {
      // Truncated or unsupported containers simply carry no embedded lyrics.
      const metadata = await parseBlob(new Blob([mergeChunks(chunks)]), { duration: false });
      tags = metadata.common.lyrics;
    } catch {
      tags = undefined;
    }
    return { sylt: syltDocument(tags), uslt: usltDocument(tags) };
  } finally {
    reader.close();
  }
}

/**
 * ID3 SYLT with millisecond timestamps (`timeStampFormat === 2`).
 *
 * MPEG-frame timestamps cannot be converted to seconds without a frame rate,
 * so they are skipped. Each synchronized entry becomes one line; the next
 * timestamp closes it. The entry text is also kept as a `word` so consumers
 * that support word timing can use it. The last entry has no measurable end,
 * so its word closes at its own start rather than inventing a duration.
 */
export function syltDocument(lyrics: readonly ILyricsTag[] | undefined): LyricsDocument | null {
  for (const tag of lyrics ?? []) {
    if (tag.timeStampFormat !== 2 || !tag.syncText?.length) continue;
    const entries = tag.syncText
      .filter((entry) => typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp))
      .map((entry) => ({ at: Number(entry.timestamp) / 1000, text: entry.text.trim() }))
      .filter((entry) => entry.text.length > 0)
      .sort((left, right) => left.at - right.at);
    if (!entries.length) continue;

    return {
      version: 1,
      timed: true,
      lines: entries.slice(0, MAX_LINES).map((entry, index) => {
        const end = entries[index + 1]?.at;
        return {
          at: entry.at,
          ...(end === undefined ? {} : { end }),
          text: entry.text,
          words: [{ at: entry.at, end: end ?? entry.at, text: entry.text }],
        };
      }),
      offsetSeconds: 0,
      ...(tag.language ? { language: tag.language } : {}),
    };
  }
  return null;
}

/**
 * ID3 USLT is plain text: no reliable per-line timing exists, so every line
 * gets `at = 0` and `timed: false`. Leading/trailing blank rows are dropped,
 * interior blank rows are preserved.
 */
export function usltDocument(lyrics: readonly ILyricsTag[] | undefined): LyricsDocument | null {
  for (const tag of lyrics ?? []) {
    const text = tag.text?.trim();
    if (!text) continue;
    const rows = text.split(/\r\n|\r|\n/).map((line) => line.trimEnd());
    let start = 0;
    let end = rows.length;
    while (start < end && !rows[start]) start += 1;
    while (end > start && !rows[end - 1]) end -= 1;
    const lines = rows.slice(start, Math.min(end, start + MAX_LINES));
    if (!lines.length) continue;
    return {
      version: 1,
      timed: false,
      lines: lines.map((line) => ({ at: 0, text: line })),
      offsetSeconds: 0,
      ...(tag.language ? { language: tag.language } : {}),
    };
  }
  return null;
}
