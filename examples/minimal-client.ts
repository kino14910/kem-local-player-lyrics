import type { LyricsDocument, LyricsProvider, LyricsService, PlayerApi } from '@kem/plugin-api';

interface Context {
  readonly player: PlayerApi;
  readonly lyrics: LyricsService;
  effect(setup: () => unknown): unknown;
}

const provider: LyricsProvider = {
  id: 'example.lyrics',
  priority: 1,
  async get({ track }) {
    if (!track.id) return null;
    const document: LyricsDocument = {
      version: 1,
      timed: false,
      lines: [{ at: 0, text: `Lyrics for ${track.title}` }],
      offsetSeconds: 0,
    };
    return document;
  },
};

export default {
  // KEM loads this plugin only after `local-player` provides these services.
  inject: ['player', 'lyrics'],
  apply(ctx: Context) {
    const unregister = ctx.lyrics.register(provider, { scope: ctx });
    const subscription = ctx.player.subscribe({
      events: ['track.changed'],
      scope: ctx,
      listener: (event) => {
        if (event.type !== 'track.changed' || !event.track) return;
        void ctx.lyrics
          .getForTrack({ trackId: event.track.id })
          .then((document) => console.info(document?.sourceId));
      },
    });

    // Explicit cleanup is safe; the scopes above also release both resources
    // automatically when this plugin's Fiber unloads.
    ctx.effect(() => () => {
      subscription.unsubscribe();
      unregister();
    });
  },
};
