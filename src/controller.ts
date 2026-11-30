import type {
  LyricsDocument,
  LyricsService,
  PlaybackClock,
  PlayerApi,
  PlayerTrack,
} from '@kem/plugin-api';
import {
  activeText,
  extrapolate,
  frameAt,
  lineStart,
  monotonicNow,
  NO_FRAME,
  type LyricFrame,
} from './sync.ts';

export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

export interface LyricsSettings {
  readonly offsetSeconds: number;
  readonly desktopCaption: boolean;
}

export const DEFAULT_LYRICS_SETTINGS: LyricsSettings = Object.freeze({
  offsetSeconds: 0,
  desktopCaption: true,
});

export interface LyricsState {
  readonly track: PlayerTrack | null;
  readonly status: LyricsStatus;
  readonly document: LyricsDocument | null;
  readonly frame: LyricFrame;
  readonly position: number;
  readonly error: string | null;
  readonly settings: LyricsSettings;
}

export interface LyricsControllerOptions {
  /** UI refresh cadence; the playback clock stays authoritative. */
  readonly tickMs?: number;
  /** Desktop caption sink; `null` clears the overlay. */
  readonly caption?: (text: string | null) => void;
}

export interface LyricsController {
  getState(): LyricsState;
  subscribe(listener: (state: LyricsState) => void): () => void;
  /** Feed track changes from the player event stream. */
  trackChanged(track: PlayerTrack | null): void;
  /** Load the track that is current right now. */
  reload(): Promise<void>;
  /** Read a fresh clock sample after a transport change. */
  refreshClock(): Promise<void>;
  /** Recompute the active frame from the clock anchor. */
  tick(): Promise<void>;
  seekToLine(index: number): Promise<void>;
  updateSettings(settings: LyricsSettings): void;
  dispose(): void;
}

/** Re-anchor at most twice a second; frames in between come from the clock. */
const CLOCK_REFRESH_MS = 500;

const INITIAL: LyricsState = Object.freeze({
  track: null,
  status: 'idle',
  document: null,
  frame: NO_FRAME,
  position: 0,
  error: null,
  settings: DEFAULT_LYRICS_SETTINGS,
});

/**
 * Owns lyric loading and sync for one player session.
 *
 * Every load carries a generation token: switching tracks (or unloading)
 * invalidates older requests, so a slow answer for the previous song can never
 * overwrite the current one. Position always comes from `getClock()`; the
 * 100 ms timer only decides how often the UI is redrawn.
 */
export function createLyricsController(
  player: PlayerApi,
  lyrics: LyricsService,
  options: LyricsControllerOptions = {},
): LyricsController {
  let state: LyricsState = INITIAL;
  let generation = 0;
  let disposed = false;
  let ticking = false;
  let captionText: string | null = null;
  let clock: PlaybackClock | null = null;
  let clockReadAt = 0;
  const listeners = new Set<(state: LyricsState) => void>();
  const timer = setInterval(() => void tick(), Math.max(16, options.tickMs ?? 100));

  function emit(patch: Partial<LyricsState>) {
    state = { ...state, ...patch };
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function caption(next: string | null) {
    if (next === captionText) return;
    captionText = next;
    try {
      options.caption?.(next);
    } catch {
      // The desktop scope may close while a caption update is in flight.
    }
  }

  function showCaption(frame: LyricFrame) {
    if (disposed) return;
    if (!state.settings.desktopCaption) {
      caption(null);
      return;
    }
    caption(activeText(state.document, frame));
  }

  async function load(track: PlayerTrack | null, force = false) {
    const token = ++generation;
    if (!track) {
      emit({ track: null, status: 'idle', document: null, frame: NO_FRAME, error: null });
      caption(null);
      return;
    }
    if (!force && state.track?.id === track.id && state.status !== 'error' && state.status !== 'idle') {
      emit({ track });
      return;
    }
      emit({ track, status: 'loading', document: null, frame: NO_FRAME, error: null });
      clock = null;
      clockReadAt = 0;
      caption(null);
    try {
      const document = await lyrics.getForTrack({ trackId: track.id });
      if (disposed || token !== generation) return;
      if (!document) {
        emit({ status: 'empty', document: null, frame: NO_FRAME });
        return;
      }
      emit({ status: 'ready', document, frame: NO_FRAME });
      await refreshClock();
    } catch (error) {
      if (disposed || token !== generation) return;
      if (codeOf(error) === 'NOT_FOUND') {
        emit({ track: null, status: 'idle', document: null, frame: NO_FRAME, error: null });
        return;
      }
      emit({
        status: 'error',
        document: null,
        frame: NO_FRAME,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  /** Read a fresh anchor after a transport change. */
  async function refreshClock() {
    if (disposed) return;
    const token = generation;
    try {
      const sample = await player.getClock();
      if (disposed || token !== generation) return;
      clock = sample;
      clockReadAt = monotonicNow();
      applyPosition(sample.positionSeconds);
    } catch {
      // The player may unload between the tick and the clock read.
    }
  }

  function applyPosition(position: number) {
    if (!state.document) return;
    const frame = frameAt(state.document, position, state.settings.offsetSeconds);
    const changed =
      frame.index !== state.frame.index ||
      frame.wordIndex !== state.frame.wordIndex ||
      position !== state.position;
    if (changed) emit({ frame, position });
    showCaption(frame);
  }

  async function tick() {
    if (disposed || ticking || !state.document) return;
    ticking = true;
    try {
      if (!clock || monotonicNow() - clockReadAt >= CLOCK_REFRESH_MS) {
        await refreshClock();
        return;
      }
      // Between samples, extrapolate from the monotonic anchor. The local
      // timer only redraws; it never decides what the playback time is.
      applyPosition(extrapolate(clock, monotonicNow()));
    } finally {
      ticking = false;
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    trackChanged(track) {
      void load(track);
    },
    async reload() {
      // Claim the request before awaiting: a track event that arrives while the
      // current-track read is pending owns the newer generation and must win.
      const token = ++generation;
      const track = await player.getCurrentTrack();
      if (disposed || token !== generation) return;
      await load(track, true);
    },
    tick,
    refreshClock,
    async seekToLine(index) {
      if (!state.document?.timed) return;
      const target = lineStart(state.document, index, state.settings.offsetSeconds);
      if (target === null) return;
      await player.seek({ seconds: target });
      await refreshClock();
    },
    updateSettings(settings) {
      const offsetSeconds = Number.isFinite(settings.offsetSeconds) ? settings.offsetSeconds : 0;
      if (
        offsetSeconds === state.settings.offsetSeconds &&
        settings.desktopCaption === state.settings.desktopCaption
      ) {
        return;
      }
      emit({ settings: Object.freeze({ offsetSeconds, desktopCaption: settings.desktopCaption }) });
      if (!settings.desktopCaption) {
        caption(null);
      } else if (state.document && clock) {
        applyPosition(extrapolate(clock, monotonicNow()));
      } else if (state.document) {
        void refreshClock();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      generation += 1;
      clearInterval(timer);
      listeners.clear();
      caption(null);
    },
  };
}

/** Public API errors are identified by `code`, never by importing the class. */
function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}
