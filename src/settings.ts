import type {
  LyricsCaptionLayout,
  LyricsLineMode,
  LyricsSettings,
} from './controller.ts';

export const OFFSET_SETTING_KEY = 'local-lyrics.offsetSeconds';
export const CAPTION_SETTING_KEY = 'local-lyrics.desktopCaption';
export const LINE_MODE_SETTING_KEY = 'local-lyrics.lineMode';
export const LAYOUT_SETTING_KEY = 'local-lyrics.captionLayout';
export const DIM_NEXT_SETTING_KEY = 'local-lyrics.dimNextLine';
export const SHRINK_NEXT_SETTING_KEY = 'local-lyrics.shrinkNextLine';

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
 * The client reads the initial runtime snapshot and subscribes for updates.
 * Missing or mistyped values never throw and never leak into playback. Enum
 * settings use their display labels as stored values, matching the generic
 * KEM settings page.
 */
export function readLyricsSettings(snapshot: unknown): LyricsSettings {
  const settings = settingsOf(snapshot);
  const offset = settings?.[OFFSET_SETTING_KEY];
  const caption = settings?.[CAPTION_SETTING_KEY];
  return {
    offsetSeconds: typeof offset === 'number' && Number.isFinite(offset) ? offset : 0,
    desktopCaption: typeof caption === 'boolean' ? caption : true,
    lineMode: lineModeOf(settings?.[LINE_MODE_SETTING_KEY]),
    captionLayout: layoutOf(settings?.[LAYOUT_SETTING_KEY]),
    dimNextLine: booleanOr(settings?.[DIM_NEXT_SETTING_KEY], true),
    shrinkNextLine: booleanOr(settings?.[SHRINK_NEXT_SETTING_KEY], true),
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

function booleanOr(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function lineModeOf(value: unknown): LyricsLineMode {
  return value === '双行' ? 'dual' : 'single';
}

function layoutOf(value: unknown): LyricsCaptionLayout {
  if (value === '左对齐') return 'left';
  if (value === '右对齐') return 'right';
  if (value === '左右分离') return 'split';
  return 'center';
}

/** Stored manifest value for a line mode; mirrors the generic settings page. */
export function lineModeSettingValue(mode: LyricsLineMode): string {
  return mode === 'dual' ? '双行' : '单行';
}

/** Stored manifest value for a caption layout. */
export function layoutSettingValue(layout: LyricsCaptionLayout): string {
  if (layout === 'left') return '左对齐';
  if (layout === 'right') return '右对齐';
  if (layout === 'split') return '左右分离';
  return '居中';
}
