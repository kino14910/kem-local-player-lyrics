import type { LyricsSettings } from './controller.ts';

export const OFFSET_SETTING_KEY = 'local-lyrics.offsetSeconds';
export const CAPTION_SETTING_KEY = 'local-lyrics.desktopCaption';

/** Structural subset of the RuntimeSnapshot KEM hands to contributions. */
interface SnapshotLike {
  readonly plugins?: readonly {
    readonly id?: string;
    readonly settings?: Readonly<Record<string, unknown>>;
  }[];
}

/**
 * Read this plugin's KEM configuration.
 *
 * Settings reach a client plugin only through contribution props, so the
 * always-mounted footer applies them even before the lyrics page is opened.
 * Missing or mistyped values never throw and never leak into playback.
 */
export function readLyricsSettings(snapshot: unknown): LyricsSettings {
  const settings = settingsOf(snapshot);
  const offset = settings?.[OFFSET_SETTING_KEY];
  const caption = settings?.[CAPTION_SETTING_KEY];
  return {
    offsetSeconds: typeof offset === 'number' && Number.isFinite(offset) ? offset : 0,
    desktopCaption: typeof caption === 'boolean' ? caption : true,
  };
}

function settingsOf(snapshot: unknown): Readonly<Record<string, unknown>> | undefined {
  try {
    const value = snapshot as SnapshotLike | null | undefined;
    return value?.plugins?.find((plugin) => plugin.id === 'local-lyrics')?.settings;
  } catch {
    return undefined;
  }
}
