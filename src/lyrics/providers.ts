import type {
  LibrarySourceApi,
  LyricsProvider,
  TrackSourceHandle,
} from '@kem/plugin-api';
import { parseLrc } from './lrc.ts';
import { createEmbeddedLyricsReader } from './embedded.ts';

/** User-editable sidecar: highest priority, it is an explicit override. */
export const LRC_PROVIDER_ID = 'local-lyrics.lrc';
export const LRC_PRIORITY = 30;
/** Synchronized embedded lyrics: accurate timing, but not user-editable. */
export const SYLT_PROVIDER_ID = 'local-lyrics.sylt';
export const SYLT_PRIORITY = 20;
/** Plain embedded text: lowest priority, never promoted to a fake timeline. */
export const USLT_PROVIDER_ID = 'local-lyrics.uslt';
export const USLT_PRIORITY = 10;

/** `.lrc` files are small; refuse to load something that is not. */
export const MAX_LRC_BYTES = 512 * 1024;
const CHUNK_BYTES = 32 * 1024;

export interface LyricsProviders {
  readonly providers: readonly LyricsProvider[];
  /** Drop in-memory metadata cache on unload. */
  dispose(): void;
}

export function createLyricsProviders(librarySource: LibrarySourceApi): LyricsProviders {
  const embedded = createEmbeddedLyricsReader(librarySource);

  return {
    providers: [
      createLrcProvider(librarySource),
      {
        id: SYLT_PROVIDER_ID,
        priority: SYLT_PRIORITY,
        timeoutMs: 4_000,
        async get({ source }) {
          if (!source) return null;
          return (await embedded.read(source)).sylt;
        },
      },
      {
        id: USLT_PROVIDER_ID,
        priority: USLT_PRIORITY,
        timeoutMs: 4_000,
        async get({ source }) {
          if (!source) return null;
          return (await embedded.read(source)).uslt;
        },
      },
    ],
    dispose: () => embedded.clear(),
  };
}

export function createLrcProvider(librarySource: LibrarySourceApi): LyricsProvider {
  return {
    id: LRC_PROVIDER_ID,
    priority: LRC_PRIORITY,
    timeoutMs: 2_000,
    async get({ lyricsSource }) {
      if (!lyricsSource) return null;
      const text = await readText(librarySource, lyricsSource);
      return text === null ? null : parseLrc(text);
    },
  };
}

/**
 * Read a small text source through the authorized reader.
 *
 * The runtime is UTF-8 only: LRC has no declared encoding, and guessing legacy
 * code pages reliably is worse than showing replacement characters.
 */
export async function readText(
  librarySource: LibrarySourceApi,
  handle: TrackSourceHandle,
  limit = MAX_LRC_BYTES,
): Promise<string | null> {
  const reader = await librarySource.open(handle);
  try {
    const size = await reader.size();
    if (size > limit) return null;
    const end = size;
    const chunks: Uint8Array[] = [];
    let offset = 0;
    while (offset < end) {
      const chunk = await reader.read(offset, Math.min(CHUNK_BYTES, end - offset));
      if (!chunk.byteLength) break;
      chunks.push(chunk);
      offset += chunk.byteLength;
    }
    const merged = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.byteLength, 0));
    let cursor = 0;
    for (const chunk of chunks) {
      merged.set(chunk, cursor);
      cursor += chunk.byteLength;
    }
    return new TextDecoder('utf-8').decode(merged);
  } finally {
    reader.close();
  }
}
