import type { CaptionContent, CaptionLine } from '@kem/client-api';
import type {
  LyricsDocument,
  LyricsService,
  PlaybackClock,
  PlayerApi,
  PlayerTrack,
} from '@kem/plugin-api';
import {
  activeText,
  captionPair,
  extrapolate,
  frameAt,
  lineStart,
  monotonicNow,
  NO_FRAME,
  type LyricFrame,
} from './sync.ts';

export type LyricsStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'error';

export type LyricsLineMode = 'single' | 'dual';
export type LyricsCaptionLayout = 'center' | 'left' | 'right' | 'split';

export interface LyricsSettings {
  readonly offsetSeconds: number;
  readonly desktopCaption: boolean;
  readonly lineMode: LyricsLineMode;
  readonly captionLayout: LyricsCaptionLayout;
  readonly dimNextLine: boolean;
  readonly shrinkNextLine: boolean;
}

export const DEFAULT_LYRICS_SETTINGS: LyricsSettings = Object.freeze({
  offsetSeconds: 0,
  desktopCaption: true,
  lineMode: 'single',
  captionLayout: 'center',
  dimNextLine: true,
  shrinkNextLine: true,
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
  readonly caption?: (content: string | CaptionContent | null) => void;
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
  /** Change only the user offset; desktop visibility is owned by the desktop API. */
  updateOffset(offsetSeconds: number): void;
  /** Show or hide the desktop caption; the single writer is the desktop API. */
  setDesktopCaption(enabled: boolean): void;
  /** Apply offset and display preferences; desktop visibility stays with the desktop API. */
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
  let captionSignature: string | null = null;
  let clock: PlaybackClock | null = null;
  let clockReadAt = 0;
  let clockRequest = 0;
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

  function caption(next: string | CaptionContent | null) {
    const signature = signatureOf(next);
    if (signature === captionSignature) return;
    captionSignature = signature;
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
    caption(
      captionContentOf(state.document, frame, state.settings, state.track),
    );
  }

  async function load(track: PlayerTrack | null, force = false) {
    if (disposed) return;
    if (track && !force && state.track?.id === track.id && state.status !== 'error' && state.status !== 'idle') {
      emit({ track });
      return;
    }
    const token = ++generation;
    clock = null;
    clockReadAt = 0;
    caption(null);
    if (!track) {
      emit({ track: null, status: 'idle', document: null, frame: NO_FRAME, position: 0, error: null });
      return;
    }
    emit({ track, status: 'loading', document: null, frame: NO_FRAME, position: 0, error: null });
    showCaption(NO_FRAME);
    try {
      const document = await lyrics.getForTrack({ trackId: track.id });
      if (disposed || token !== generation) return;
      if (!document) {
        emit({ status: 'empty', document: null, frame: NO_FRAME });
        showCaption(NO_FRAME);
        return;
      }
      emit({ status: 'ready', document, frame: NO_FRAME });
      await refreshClock();
    } catch (error) {
      if (disposed || token !== generation) return;
      if (codeOf(error) === 'NOT_FOUND') {
        emit({ track: null, status: 'idle', document: null, frame: NO_FRAME, error: null });
        showCaption(NO_FRAME);
        return;
      }
      emit({
        status: 'error',
        document: null,
        frame: NO_FRAME,
        error: error instanceof Error ? error.message : String(error),
      });
      showCaption(NO_FRAME);
    }
  }

  /** Read a fresh anchor after a transport change. */
  async function refreshClock() {
    if (disposed) return;
    const token = generation;
    const request = ++clockRequest;
    try {
      const sample = await player.getClock();
      if (disposed || token !== generation || request !== clockRequest || sample.trackId !== state.track?.id) return;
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

  function updateOffset(offsetSeconds: number) {
    if (disposed) return;
    const next = Number.isFinite(offsetSeconds) ? offsetSeconds : 0;
    if (next === state.settings.offsetSeconds) return;
    emit({ settings: Object.freeze({ ...state.settings, offsetSeconds: next }) });
    if (state.document && clock) {
      applyPosition(extrapolate(clock, monotonicNow()));
    } else if (state.document) {
      void refreshClock();
    }
  }

  function setDesktopCaption(enabled: boolean) {
    if (disposed) return;
    if (enabled === state.settings.desktopCaption) return;
    emit({
      settings: Object.freeze({ ...state.settings, desktopCaption: enabled }),
    });
    if (!enabled) {
      caption(null);
    } else if (state.document && clock) {
      applyPosition(extrapolate(clock, monotonicNow()));
    } else if (state.document) {
      void refreshClock();
    }
  }

  function updateDisplay(settings: LyricsSettings) {
    if (disposed) return;
    const current = state.settings;
    const lineMode = settings.lineMode ?? current.lineMode;
    const captionLayout = settings.captionLayout ?? current.captionLayout;
    const dimNextLine = settings.dimNextLine ?? current.dimNextLine;
    const shrinkNextLine = settings.shrinkNextLine ?? current.shrinkNextLine;
    if (
      lineMode === current.lineMode &&
      captionLayout === current.captionLayout &&
      dimNextLine === current.dimNextLine &&
      shrinkNextLine === current.shrinkNextLine
    )
      return;
    emit({
      settings: Object.freeze({
        ...current,
        lineMode,
        captionLayout,
        dimNextLine,
        shrinkNextLine,
      }),
    });
    showCaption(state.frame);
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
      if (disposed) return;
      const token = ++generation;
      try {
        const track = await player.getCurrentTrack();
        if (disposed || token !== generation) return;
        await load(track, true);
      } catch (error) {
        if (disposed || token !== generation) return;
        clock = null;
        caption(null);
        emit({ status: 'error', document: null, frame: NO_FRAME, position: 0,
          error: error instanceof Error ? error.message : String(error) });
        showCaption(NO_FRAME);
      }
    },
    tick,
    refreshClock,
    async seekToLine(index) {
      if (disposed || !state.document?.timed) return;
      const target = lineStart(state.document, index, state.settings.offsetSeconds);
      if (target === null) return;
      await player.seek({ seconds: target });
      await refreshClock();
    },
    updateOffset,
    setDesktopCaption,
    updateSettings(settings) {
      updateOffset(settings.offsetSeconds);
      updateDisplay(settings);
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

/**
 * Build the desktop caption payload for one frame.
 *
 * Single mode keeps the original one-line string. Dual mode pairs the current
 * line with the next one; on the last line it keeps the previous pair instead
 * of leaving one row empty, repeating the current line or looping back. When
 * the song has no usable timed lyrics the track title fills the overlay so the
 * area does not disappear.
 */
export function captionContentOf(
  document: LyricsDocument | null,
  frame: LyricFrame,
  settings: LyricsSettings,
  track: PlayerTrack | null,
): string | CaptionContent | null {
  if (settings.lineMode === 'single') {
    const text = activeText(document, frame);
    if (text === null) return null;
    // The centered single-line path stays a plain string. Left/right need the
    // structured form because the host owns text placement.
    if (settings.captionLayout === 'center' || settings.captionLayout === 'split')
      return text;
    return { dual: false, layout: settings.captionLayout, lines: [{ text }] };
  }

  const pair = captionPair(document, frame);
  if (pair) {
    const primary: CaptionLine = { text: pair.current };
    let lines: CaptionContent['lines'];
    if (pair.adjacent === null) {
      lines = [primary];
    } else {
      const secondary: CaptionLine = {
        text: pair.adjacent,
        ...(settings.dimNextLine && { dim: true }),
        ...(settings.shrinkNextLine && { smaller: true }),
      };
      lines =
        settings.captionLayout === 'split' || pair.adjacentIsNext
          ? [primary, secondary]
          : [secondary, primary];
    }
    return { dual: true, layout: settings.captionLayout, lines };
  }

  if (!document || !document.timed || document.lines.length === 0) {
    const title = track?.title?.trim();
    if (title)
      return {
        dual: true,
        layout: settings.captionLayout,
        lines: [{ text: title }],
      };
  }
  return null;
}

function signatureOf(content: string | CaptionContent | null): string {
  if (content === null) return 'null';
  return typeof content === 'string'
    ? `text:${content}`
    : `content:${JSON.stringify(content)}`;
}

/** Public API errors are identified by `code`, never by importing the class. */
function codeOf(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === 'string' ? code : undefined;
}
