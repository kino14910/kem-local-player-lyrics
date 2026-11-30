import type {
  LibrarySourceApi,
  LyricsService,
  PlayerApi,
} from '@kem/plugin-api';
import { createLyricsController, type LyricsController } from './controller.ts';
import { createLyricsProviders } from './lyrics/providers.ts';

/** The subset of a Cordis context this plugin needs. */
export interface LyricsPluginHost {
  readonly player: PlayerApi;
  readonly lyrics: LyricsService;
  readonly librarySource: LibrarySourceApi;
  effect(setup: () => unknown): unknown;
}

export interface LyricsPluginOptions {
  /** Desktop caption sink; `null` clears it. Omitted in tests and headless use. */
  readonly caption?: (text: string | null) => void;
  /** UI refresh cadence; defaults to 100 ms. */
  readonly tickMs?: number;
}

export interface LyricsPluginRuntime {
  readonly controller: LyricsController;
  dispose(): void;
}

/**
 * Register the providers and start syncing for the current track.
 *
 * Everything is owned by the calling Fiber: providers use `scope: host`, the
 * player subscription uses the same scope, and `dispose()` stops the timer and
 * clears the caption. The plugin communicates with the player exclusively
 * through the public `player`, `lyrics` and `librarySource` services.
 */
export function activateLyricsPlugin(
  host: LyricsPluginHost,
  options: LyricsPluginOptions = {},
): LyricsPluginRuntime {
  const providers = createLyricsProviders(host.librarySource);
  const unregister = providers.providers.map((provider) =>
    host.lyrics.register(provider, { scope: host }),
  );

  const controller = createLyricsController(host.player, host.lyrics, {
    caption: options.caption,
    tickMs: options.tickMs,
  });

  host.player.subscribe({
    events: ['track.changed', 'state.changed'],
    scope: host,
    listener: (event) => {
      if (event.type === 'track.changed') controller.trackChanged(event.track);
      else if (event.type === 'state.changed') void controller.refreshClock();
    },
  });

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    controller.dispose();
    for (const disposeProvider of unregister) disposeProvider();
    providers.dispose();
  };
  host.effect(() => () => dispose());
  void controller.reload();

  return { controller, dispose };
}
