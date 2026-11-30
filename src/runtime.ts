import type { LyricsPluginRuntime } from './plugin.ts';

/**
 * The active plugin instance, so the nav page can reach the controller without
 * props crossing the KEM contribution boundary. Cleared on unload; a re-enable
 * installs a fresh runtime instead of reusing a dead one.
 */
let current: LyricsPluginRuntime | null = null;

export function setLyricsRuntime(runtime: LyricsPluginRuntime): void {
  current = runtime;
}

export function clearLyricsRuntime(runtime: LyricsPluginRuntime): void {
  if (current === runtime) current = null;
}

export function getLyricsRuntime(): LyricsPluginRuntime | null {
  return current;
}
