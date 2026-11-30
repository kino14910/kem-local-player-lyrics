import type {
  LibrarySourceApi,
  LyricsService,
  PlayerApi,
} from '@kem/plugin-api';
import LyricsIcon from './LyricsIcon.svelte';
import LyricsPage from './LyricsPage.svelte';
import LyricsFooter from './LyricsFooter.svelte';
import { activateLyricsPlugin, type LyricsPluginRuntime } from './plugin.ts';
import { openDesktopCaption } from './desktop-caption.ts';
import { clearLyricsRuntime, setLyricsRuntime } from './runtime.ts';

interface ClientContext {
  effect(setup: () => unknown): unknown;
  player: PlayerApi;
  lyrics: LyricsService;
  librarySource: LibrarySourceApi;
  navRail: {
    add(item: { id: string; label: string; icon?: unknown; view: unknown }): () => Promise<void>;
  };
  surfaces: {
    register(name: 'footer', id: string, component: unknown): () => Promise<void>;
  };
}

export default {
  // KEM loads this plugin only while `local-player` is enabled and all three
  // services are provided; unloading the player unloads this plugin first.
  inject: ['navRail', 'surfaces', 'player', 'lyrics', 'librarySource'],

  apply(ctx: ClientContext) {
    // Own overlay scope: the player no longer writes captions, so exactly one
    // desktop lyric line is visible at a time.
    const caption = openDesktopCaption();
    const runtime: LyricsPluginRuntime = activateLyricsPlugin(ctx, {
      caption: caption ? (text) => caption.set(text) : undefined,
    });
    setLyricsRuntime(runtime);

    const removeNav = ctx.navRail.add({
      id: 'local-lyrics',
      label: '歌词',
      icon: LyricsIcon,
      view: LyricsPage,
    });
    const removeFooter = ctx.surfaces.register('footer', 'local-lyrics', LyricsFooter);

    ctx.effect(() => async () => {
      await Promise.all([removeNav(), removeFooter()]);
      clearLyricsRuntime(runtime);
      caption?.set(null);
      await caption?.close();
    });
  },
};
