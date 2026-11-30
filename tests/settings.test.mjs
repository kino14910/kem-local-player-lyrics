import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CAPTION_SETTING_KEY,
  OFFSET_SETTING_KEY,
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
    readLyricsSettings(snapshot({ [OFFSET_SETTING_KEY]: -1.25, [CAPTION_SETTING_KEY]: false })),
    { offsetSeconds: -1.25, desktopCaption: false },
  );
});

test('missing or malformed settings fall back without affecting the player', () => {
  assert.deepEqual(readLyricsSettings(null), { offsetSeconds: 0, desktopCaption: true });
  assert.deepEqual(readLyricsSettings({ plugins: null }), {
    offsetSeconds: 0,
    desktopCaption: true,
  });
  assert.deepEqual(
    readLyricsSettings(snapshot({ [OFFSET_SETTING_KEY]: Number.NaN, [CAPTION_SETTING_KEY]: 'no' })),
    { offsetSeconds: 0, desktopCaption: true },
  );
});
