import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_LYRICS_SETTINGS } from '../src/controller.ts';
import {
  CAPTION_SETTING_KEY,
  DIM_NEXT_SETTING_KEY,
  LAYOUT_SETTING_KEY,
  LINE_MODE_SETTING_KEY,
  OFFSET_SETTING_KEY,
  SHRINK_NEXT_SETTING_KEY,
  layoutSettingValue,
  lineModeSettingValue,
  readLyricsSettings,
} from '../src/settings.ts';

const snapshot = (settings) => ({
  plugins: [
    { id: 'local-player', settings: { [OFFSET_SETTING_KEY]: 30 } },
    { id: 'local-lyrics', settings },
  ],
});

test('reads namespaced KEM settings from the contribution snapshot', () => {
  assert.deepEqual(
    readLyricsSettings(snapshot({
      [OFFSET_SETTING_KEY]: -1.25,
      [CAPTION_SETTING_KEY]: false,
      [LINE_MODE_SETTING_KEY]: '双行',
      [LAYOUT_SETTING_KEY]: '左右分离',
      [DIM_NEXT_SETTING_KEY]: false,
      [SHRINK_NEXT_SETTING_KEY]: true,
    })),
    {
      offsetSeconds: -1.25,
      desktopCaption: false,
      lineMode: 'dual',
      captionLayout: 'split',
      dimNextLine: false,
      shrinkNextLine: true,
    },
  );
  assert.equal(
    readLyricsSettings(snapshot({ [LAYOUT_SETTING_KEY]: '右对齐' })).captionLayout,
    'right',
  );
});

test('missing or malformed settings fall back without affecting the player', () => {
  assert.deepEqual(readLyricsSettings(null), DEFAULT_LYRICS_SETTINGS);
  assert.deepEqual(readLyricsSettings({ plugins: null }), DEFAULT_LYRICS_SETTINGS);
  assert.deepEqual(
    readLyricsSettings(snapshot({
      [OFFSET_SETTING_KEY]: Number.NaN,
      [CAPTION_SETTING_KEY]: 'no',
      [LINE_MODE_SETTING_KEY]: '三行',
      [LAYOUT_SETTING_KEY]: '顶部',
      [DIM_NEXT_SETTING_KEY]: 'yes',
      [SHRINK_NEXT_SETTING_KEY]: 1,
    })),
    DEFAULT_LYRICS_SETTINGS,
  );
});

test('stored labels round-trip through the display settings', () => {
  for (const lineMode of ['single', 'dual'])
    assert.equal(
      readLyricsSettings(
        snapshot({ [LINE_MODE_SETTING_KEY]: lineModeSettingValue(lineMode) }),
      ).lineMode,
      lineMode,
    );
  for (const layout of ['center', 'left', 'right', 'split'])
    assert.equal(
      readLyricsSettings(
        snapshot({ [LAYOUT_SETTING_KEY]: layoutSettingValue(layout) }),
      ).captionLayout,
      layout,
    );
});
