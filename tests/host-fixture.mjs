/**
 * Contract-level test doubles for the three public services this plugin
 * consumes: `player`, `lyrics` and `librarySource`.
 *
 * The plugin ships as its own repository, so it must be verifiable without the
 * player implementation. These doubles implement the published contracts only
 * (`@kem/plugin-api`); no player internals leak in. The behaviour the plugin
 * depends on is reproduced faithfully:
 *
 * - the playback clock is a monotonic anchor (`rate` is 1 only while playing),
 * - lyrics providers are queried by `priority` first and registration order
 *   second, and the first valid document wins,
 * - a provider registered with a `scope` is unregistered when that scope is
 *   released, and `sourceId` is stamped by the service when absent,
 * - a source handle only addresses `(audio|lyrics-sidecar):<trackId>`.
 */

import { Service } from '@deepseek-ai/cordis';

/** Rejection with the public `PluginApiError` shape (`code` + `retryable`). */
export class FakeServiceError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'FakeServiceError';
    this.code = code;
    this.retryable = false;
  }
}

const HANDLE = /^(audio|lyrics-sidecar):([A-Za-z0-9_-]{1,128})$/;

/** Monotonic clock, matching the player's `anchorMonotonicMs` semantics. */
export function monotonicNow() {
  return typeof performance === 'undefined' ? Date.now() : performance.now();
}

/** A queue entry as the public `PlayerTrack` contract describes it. */
export function makeTrack(id, overrides = {}) {
  return Object.freeze({
    id,
    title: overrides.title ?? `Track ${id}`,
    artist: overrides.artist ?? 'Tester',
    album: overrides.album ?? 'Album',
    duration: overrides.duration ?? 180,
    ...(overrides.trackNumber === undefined ? {} : { trackNumber: overrides.trackNumber }),
    ...(overrides.year === undefined ? {} : { year: overrides.year }),
  });
}

/**
 * A `PlayerApi` double.
 *
 * The queue is a fixed list; transport commands move the play head and the
 * clock anchor. Nothing plays real audio — the point is the contract, not the
 * engine.
 */
export function createFakePlayer(tracks, options = {}) {
  const sessionId = options.sessionId ?? 'session-1';
  const state = {
    tracks: [...tracks],
    currentTrackId: options.currentTrackId ?? tracks[0]?.id ?? null,
    playbackState: options.playbackState ?? 'paused',
    position: options.position ?? 0,
    anchorMonotonicMs: monotonicNow(),
    volume: options.volume ?? 1,
    muted: false,
    revision: 1,
    queueRevision: 1,
    sequence: 0,
  };
  const subscribers = new Set();
  let nextSubscriptionId = 0;

  const currentTrack = () => state.tracks.find((track) => track.id === state.currentTrackId) ?? null;
  const requireTrack = (trackId) => {
    if (typeof trackId !== 'string' || !trackId.trim()) {
      throw new FakeServiceError('INVALID_ARGUMENT', 'trackId must be a non-empty string.');
    }
    const track = state.tracks.find((item) => item.id === trackId);
    if (!track) throw new FakeServiceError('NOT_FOUND', `Track "${trackId}" is not in the queue.`);
    return track;
  };
  const rate = () => (state.playbackState === 'playing' ? 1 : 0);

  function clock() {
    const elapsed = rate() ? (monotonicNow() - state.anchorMonotonicMs) / 1000 : 0;
    return Object.freeze({
      sessionId,
      trackId: state.currentTrackId,
      state: state.playbackState,
      positionSeconds: state.position + elapsed,
      anchorMonotonicMs: state.anchorMonotonicMs,
      rate: rate(),
    });
  }

  function emit(event) {
    state.sequence += 1;
    const payload = Object.freeze({
      sessionId,
      sequence: state.sequence,
      emittedAt: Date.now(),
      ...event,
    });
    for (const entry of [...subscribers]) {
      if (entry.events && !entry.events.includes(payload.type)) continue;
      entry.listener(payload);
    }
  }

  function setState(next) {
    if (state.playbackState === next) return;
    state.playbackState = next;
    state.anchorMonotonicMs = monotonicNow();
    emit({ type: 'state.changed', state: next });
  }

  const api = {
    version: 1,

    getCapabilities: async () => ({ read: true, control: true, queueWrite: true, clock: true }),

    getSnapshot: async () => ({
      sessionId,
      revision: state.revision,
      state: state.playbackState,
      currentTrack: currentTrack(),
      progress: { position: clock().positionSeconds, duration: currentTrack()?.duration ?? 0 },
      clock: clock(),
      volume: { value: state.volume, muted: state.muted },
      queueRevision: state.queueRevision,
      error: null,
    }),

    getCurrentTrack: async () => currentTrack(),
    getTrack: async ({ trackId }) => state.tracks.find((track) => track.id === trackId) ?? null,

    getTrackSources: async ({ trackId }) => {
      requireTrack(trackId);
      const sidecar = options.sidecars?.[trackId];
      return Object.freeze({
        audio: Object.freeze({ id: `audio:${trackId}`, kind: 'audio' }),
        lyricsSidecar: sidecar
          ? Object.freeze({ id: `lyrics-sidecar:${trackId}`, kind: 'lyrics-sidecar' })
          : null,
      });
    },

    getPlaybackState: async () => state.playbackState,

    getProgress: async () => ({
      position: clock().positionSeconds,
      duration: currentTrack()?.duration ?? 0,
    }),

    getClock: async () => clock(),

    getVolume: async () => ({ value: state.volume, muted: state.muted }),

    play: async (input) => {
      if (input?.trackId !== undefined) {
        requireTrack(input.trackId);
        const changed = state.currentTrackId !== input.trackId;
        state.currentTrackId = input.trackId;
        if (changed) {
          state.position = 0;
          state.anchorMonotonicMs = monotonicNow();
          emit({ type: 'track.changed', track: currentTrack(), queueRevision: state.queueRevision });
        }
      }
      setState('playing');
    },

    pause: async () => {
      state.position = clock().positionSeconds;
      setState('paused');
    },

    stop: async () => {
      state.position = 0;
      state.anchorMonotonicMs = monotonicNow();
      setState('stopped');
    },

    next: async () => {
      const index = state.tracks.findIndex((track) => track.id === state.currentTrackId);
      const next = state.tracks[index + 1];
      if (next) await api.play({ trackId: next.id });
    },

    previous: async () => {
      const index = state.tracks.findIndex((track) => track.id === state.currentTrackId);
      const previous = state.tracks[index - 1];
      if (previous) await api.play({ trackId: previous.id });
    },

    seek: async ({ seconds }) => {
      if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
        throw new FakeServiceError('INVALID_ARGUMENT', 'seconds must be a non-negative number.');
      }
      const duration = currentTrack()?.duration ?? Number.POSITIVE_INFINITY;
      state.position = Math.min(seconds, duration);
      state.anchorMonotonicMs = monotonicNow();
      return { position: state.position, duration };
    },

    setVolume: async (command) => {
      if (command.muted !== undefined) state.muted = command.muted;
      if (command.volume !== undefined) state.volume = command.volume;
      emit({ type: 'volume.changed', volume: { value: state.volume, muted: state.muted } });
    },

    subscribe: ({ events, listener, scope } = {}) => {
      if (typeof listener !== 'function') {
        throw new FakeServiceError('INVALID_ARGUMENT', 'subscribe requires a listener function.');
      }
      const entry = { events: events ? [...events] : null, listener };
      subscribers.add(entry);
      let closed = false;
      const close = () => {
        if (closed) return;
        closed = true;
        subscribers.delete(entry);
      };
      if (scope) scope.effect(() => close);
      nextSubscriptionId += 1;
      return {
        id: `fake-player-subscription-${nextSubscriptionId}`,
        get closed() {
          return closed;
        },
        unsubscribe: close,
      };
    },

    queue: {
      get: async ({ offset = 0, limit = 50 } = {}) => ({
        revision: state.queueRevision,
        total: state.tracks.length,
        items: state.tracks.slice(offset, offset + limit),
      }),
      play: async ({ trackId }) => api.play({ trackId }),
      add: async () => {},
      remove: async () => {},
      move: async () => {},
      clear: async () => {
        state.tracks = [];
        state.currentTrackId = null;
        state.queueRevision += 1;
        emit({ type: 'queue.changed', revision: state.queueRevision });
      },
    },
  };

  return { api, state };
}

/**
 * A `LyricsService` double: provider registry plus one ordered lookup.
 *
 * Providers are queried sequentially, highest `priority` first and, for equal
 * priorities, in registration order. A provider that returns `null` or throws
 * moves on to the next one; the first document wins.
 */
export function createFakeLyrics(player) {
  const providers = new Map();
  let order = 0;

  const api = {
    register: (provider, registerOptions) => {
      if (!provider || typeof provider.id !== 'string' || !provider.id.trim()) {
        throw new FakeServiceError('INVALID_ARGUMENT', 'Lyrics provider must have an id.');
      }
      if (typeof provider.priority !== 'number' || !Number.isFinite(provider.priority)) {
        throw new FakeServiceError('INVALID_ARGUMENT', 'Lyrics provider priority must be a finite number.');
      }
      if (typeof provider.get !== 'function') {
        throw new FakeServiceError('INVALID_ARGUMENT', 'Lyrics provider must implement get().');
      }
      if (providers.has(provider.id)) {
        throw new FakeServiceError('INVALID_ARGUMENT', `Lyrics provider "${provider.id}" is already registered.`);
      }
      const entry = { provider, order: ++order };
      providers.set(provider.id, entry);

      let closed = false;
      const teardown = () => {
        if (closed) return;
        closed = true;
        if (providers.get(provider.id) === entry) providers.delete(provider.id);
      };
      if (registerOptions?.scope) registerOptions.scope.effect(() => teardown);
      return teardown;
    },

    getForTrack: async ({ trackId }) => {
      const track = await player.getTrack({ trackId });
      if (!track) {
        throw new FakeServiceError('NOT_FOUND', `Track "${trackId}" is not in the queue.`);
      }
      const sources = await player.getTrackSources({ trackId });
      const ordered = [...providers.values()].sort(
        (left, right) =>
          right.provider.priority - left.provider.priority || left.order - right.order,
      );
      for (const { provider } of ordered) {
        let document;
        try {
          document = await provider.get({
            track,
            source: sources.audio ?? undefined,
            lyricsSource: sources.lyricsSidecar ?? undefined,
          });
        } catch {
          // A failing provider must not hide the next one.
          continue;
        }
        if (!document) continue;
        // Provenance is stamped by the service, not by every provider.
        return document.sourceId ? document : Object.freeze({ ...document, sourceId: provider.id });
      }
      return null;
    },
  };

  return { api, providers };
}

/** A `LibrarySourceApi` double over in-memory bytes, keyed by handle id. */
export function createFakeLibrarySource(blobs) {
  const api = {
    open: async (handle, options) => {
      if (!handle || typeof handle !== 'object') {
        throw new FakeServiceError('INVALID_ARGUMENT', 'Track source handle must be an object.');
      }
      const { id, kind } = handle;
      if (kind !== 'audio' && kind !== 'lyrics-sidecar') {
        throw new FakeServiceError('INVALID_ARGUMENT', 'Unknown track source kind.');
      }
      const match = HANDLE.exec(String(id));
      if (!match || match[1] !== kind) {
        throw new FakeServiceError('INVALID_ARGUMENT', `Malformed track source handle: ${id}`);
      }
      const bytes = blobs.get(id);
      if (!bytes) {
        throw new FakeServiceError('NOT_FOUND', `No authorized ${kind} source for track "${match[2]}".`);
      }
      let closed = false;
      const reader = {
        async size() {
          if (closed) throw new FakeServiceError('PLUGIN_INACTIVE', 'This track source reader is closed.');
          return bytes.byteLength;
        },
        async read(offset, length) {
          if (closed) throw new FakeServiceError('PLUGIN_INACTIVE', 'This track source reader is closed.');
          const start = Math.max(0, Math.trunc(offset));
          const count = Math.max(0, Math.trunc(length));
          return bytes.slice(start, start + count);
        },
        close() {
          closed = true;
        },
      };
      if (options?.scope) options.scope.effect(() => () => reader.close());
      return reader;
    },
  };

  return { api };
}

/**
 * A complete host: the three services this plugin injects.
 *
 * `sidecars` maps a track id to the raw `.lrc` text next to it; `audio` maps a
 * track id to the bytes of its media file.
 */
export function createHostFixture({ tracks = [], sidecars = {}, audio = {} } = {}) {
  const player = createFakePlayer(tracks, { sidecars });
  const blobs = new Map();
  const encoder = new TextEncoder();
  for (const track of tracks) {
    blobs.set(`audio:${track.id}`, encoder.encode(audio[track.id] ?? 'audio'));
    const sidecar = sidecars[track.id];
    if (sidecar) blobs.set(`lyrics-sidecar:${track.id}`, encoder.encode(sidecar));
  }
  const librarySource = createFakeLibrarySource(blobs);
  const lyrics = createFakeLyrics(player.api);
  return { player: player.api, lyrics: lyrics.api, librarySource: librarySource.api };
}
/** Client-side KEM services, modeled at the contribution boundary. */
export function createClientHostFixture({ rejectBinding = false, initialEnabled = true } = {}) {
  const entries = { nav: null, footer: null, tray: null, binding: null };
  const captions = [];
  const saved = [];
  let opened = 0;
  let closed = 0;
  let snapshot = null;
  const snapshots = new Set();
  const captionActions = new Set();
  const setSnapshot = (offset = 0, overrides = {}) => {
    snapshot = { plugins: [{ id: 'local-lyrics', settings: {
      'local-lyrics.offsetSeconds': offset,
      'local-lyrics.desktopCaption': initialEnabled,
      'local-lyrics.lineMode': '单行',
      'local-lyrics.captionLayout': '居中',
      'local-lyrics.dimNextLine': true,
      'local-lyrics.shrinkNextLine': true,
      ...overrides,
    } }] };
    for (const listener of snapshots) listener(snapshot);
  };
  setSnapshot();
  function register(ctx, key, item) {
    entries[key] = item;
    return ctx.effect(() => () => { entries[key] = null; });
  }
  return {
    entries, captions, saved, setSnapshot,
    get opened() { return opened; },
    get closed() { return closed; },
    get subscriptions() { return snapshots.size; },
    get captionListeners() { return captionActions.size; },
    emitCaptionAction(action) {
      for (const listener of [...captionActions]) listener(action);
    },
    services: {
      navRail: { add(item) { return register(this.ctx, 'nav', item); } },
      surfaces: { register(_name, _id, component) { return register(this.ctx, 'footer', component); } },
      tray: {
        registerItem(item) { return register(this.ctx, 'tray', item); },
        updateItem: (_id, patch) => Object.assign(entries.tray, patch),
      },
      settingBindings: {
        bind(binding) {
          if (rejectBinding) throw new Error('binding failed');
          return register(this.ctx, 'binding', binding);
        },
      },
      runtimeSnapshot: {
        get: () => snapshot,
        subscribe(listener) {
          snapshots.add(listener);
          listener(snapshot);
          return () => snapshots.delete(listener);
        },
      },
      desktop: {
        async openCaption() {
          opened++;
          return {
            async set(text) { captions.push(text); },
            async close() { closed++; },
            onAction(listener) {
              captionActions.add(listener);
              return () => captionActions.delete(listener);
            },
          };
        },
        async setSetting(key, value) { saved.push([key, value]); },
      },
    },
  };
}

export function createFooterActionsFixture() {
  let current = null;
  return {
    get current() { return current; },
    api: {
      register(action, { scope }) {
        current = { ...action };
        return scope.effect(() => () => { current = null; });
      },
      update(_id, patch) { Object.assign(current, patch); },
    },
  };
}

export function provideClientHost(ctx, services) {
  class HostService extends Service {}
  for (const [name, methods] of Object.entries(services)) {
    Object.assign(new HostService(ctx, name), methods);
  }
}
