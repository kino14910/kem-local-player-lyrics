/** The caption overlay KEM exposes to client plugins (one line, click-through). */
interface CaptionBridge {
  open(): Promise<string>;
  caption(scope: string, text: string | null): Promise<void>;
  close(scope: string): Promise<void>;
}

interface DesktopWindow extends Window {
  kemDesktop?: { contributions?: CaptionBridge };
}

export interface CaptionSink {
  /** Replace the overlay text; `null` closes the overlay window. */
  set(text: string | null): void;
  close(): Promise<void>;
}

/**
 * Own the desktop lyric overlay through KEM's contribution bridge.
 *
 * This is the same primitive the player used for its track caption; the plugin
 * opens its **own** scope so unloading it can never close the player's tray.
 * Returns `null` outside a KEM renderer.
 */
export function openDesktopCaption(): CaptionSink | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as DesktopWindow).kemDesktop?.contributions;
  if (!bridge) return null;

  let scope: string | undefined;
  let closed = false;
  let latest: string | null | undefined;

  const opening = bridge
    .open()
    .then(async (key) => {
      if (closed) {
        await bridge.close(key).catch(() => {});
        return;
      }
      scope = key;
      if (latest !== undefined) await bridge.caption(key, latest).catch(() => {});
    })
    .catch(() => {});

  return {
    set(text) {
      if (closed) return;
      latest = text;
      if (scope) void bridge.caption(scope, text).catch(() => {});
    },
    async close() {
      if (closed) return;
      closed = true;
      await opening;
      if (scope) await bridge.close(scope).catch(() => {});
    },
  };
}
