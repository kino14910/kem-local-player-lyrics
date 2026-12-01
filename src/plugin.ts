import type { Context } from '@deepseek-ai/cordis';
import type { CaptionContent } from '@kem/client-api';
import type { LibrarySourceApi, LyricsService, PlayerApi, TrackSourceReader } from '@kem/plugin-api';
import { createLyricsController, type LyricsController } from './controller.ts';
import { createLyricsProviders } from './lyrics/providers.ts';

type EffectScope = Pick<Context, 'effect'>;

export interface LyricsPluginHost extends EffectScope {
  readonly player: PlayerApi;
  readonly lyrics: LyricsService;
}

export interface LyricsPluginOptions {
  readonly caption?: (content: string | CaptionContent | null) => void;
  readonly tickMs?: number;
}

export function activateLyricsPlugin(
  host: LyricsPluginHost,
  options: LyricsPluginOptions = {},
): LyricsController {
  const controller = createLyricsController(host.player, host.lyrics, options);
  host.effect(() => controller.dispose);
  host.player.subscribe({
    events: ['track.changed', 'state.changed'],
    scope: host,
    listener: (event) => {
      if (event.type === 'track.changed') controller.trackChanged(event.track);
      else if (event.type === 'state.changed') void controller.refreshClock();
    },
  });
  void controller.reload();
  return controller;
}

export function registerLocalProviders(
  scope: EffectScope & { readonly librarySource: LibrarySourceApi },
  lyrics: LyricsService,
  controller: LyricsController,
): void {
  // This batch participates in one effect. If registration fails partway,
  // Cordis rolls back earlier entries before the child handles the error.
  scope.effect(function* () {
    yield () => { void controller.reload(); };
    const owned = ownReaders(scope.librarySource);
    yield owned.close;
    const providers = createLyricsProviders(owned.api);
    yield providers.dispose;
    for (const provider of providers.providers) yield lyrics.register(provider);
  });
  void controller.reload();
}

/** Release active readers immediately and close any open that resolves after detach. */
function ownReaders(source: LibrarySourceApi) {
  const readers = new Set<TrackSourceReader>();
  let closed = false;
  const inactive = () => new Error('歌词来源已卸载');
  const api: LibrarySourceApi = {
    async open(handle) {
      if (closed) throw inactive();
      const reader = await source.open(handle);
      if (closed) {
        reader.close();
        throw inactive();
      }
      readers.add(reader);
      return {
        size: () => reader.size(),
        read: (offset, length) => reader.read(offset, length),
        close() {
          if (readers.delete(reader)) reader.close();
        },
      };
    },
  };
  return {
    api,
    close() {
      closed = true;
      for (const reader of readers) reader.close();
      readers.clear();
    },
  };
}
