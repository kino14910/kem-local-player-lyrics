import { captionContentOf, type LyricsController } from './controller.ts';
import type { CaptionSink } from './desktop-caption.ts';

export interface DesktopLyricsState {
  available: boolean;
  enabled: boolean;
}

/**
 * Public control surface consumed by the footer button, the generic settings
 * page and KEM's tray contribution. All three call the same `setEnabled()` and
 * observe the same state; none of them keeps its own copy.
 */
export interface DesktopLyricsApi {
  isAvailable(): boolean;
  getEnabled(): boolean;
  getState(): DesktopLyricsState;
  setEnabled(enabled: boolean): Promise<void>;
  toggle(): Promise<void>;
  onEnabledChange(callback: (enabled: boolean) => void): () => void;
  onStateChange(callback: (state: DesktopLyricsState) => void): () => void;
  dispose(): void;
}

export interface DesktopLyricsOptions {
  controller: LyricsController;
  /** Overlay owned by this plugin activation; `null` means unavailable. */
  caption: CaptionSink | null;
  initialEnabled: boolean;
  persist(enabled: boolean): Promise<void>;
}

export function createDesktopLyricsApi(
  options: DesktopLyricsOptions,
): DesktopLyricsApi {
  const { controller, caption, persist } = options;
  let enabled = options.initialEnabled && caption?.isAvailable() === true;
  controller.setDesktopCaption(enabled);
  let disposed = false;
  let queue: Promise<void> = Promise.resolve();
  const stateListeners = new Set<(state: DesktopLyricsState) => void>();
  const enabledListeners = new Set<(enabled: boolean) => void>();
  const stopCaptionErrors = caption?.onError((error) => {
    console.warn('桌面歌词窗口不可用', error);
    reportUnavailable();
  });

  function state(): DesktopLyricsState {
    return {
      available: !disposed && caption !== null && caption.isAvailable(),
      enabled,
    };
  }

  function notify(previousEnabled: boolean) {
    const next = state();
    for (const listener of [...stateListeners]) {
      try {
        listener(next);
      } catch (error) {
        console.error(error);
      }
    }
    if (next.enabled === previousEnabled) return;
    for (const listener of [...enabledListeners]) {
      try {
        listener(next.enabled);
      } catch (error) {
        console.error(error);
      }
    }
  }

  function apply(next: boolean) {
    const previous = enabled;
    if (next === previous) return false;
    enabled = next;
    controller.setDesktopCaption(next);
    return true;
  }

  function reportUnavailable() {
    if (disposed) return;
    const previous = enabled;
    if (enabled) apply(false);
    notify(previous);
  }

  function assertActive() {
    if (disposed) throw new Error('桌面歌词能力已卸载');
  }

  async function applyChange(next: boolean) {
    assertActive();
    if (next && !caption?.isAvailable()) throw new Error('桌面歌词不可用');
    if (next === enabled) return;

    if (next && caption) {
      const { document, frame, settings, track } = controller.getState();
      // The native scope can open before the first nonempty caption constructs
      // the window. Confirm that write before saving the preference.
      await caption.write(captionContentOf(document, frame, settings, track));
      assertActive();
    }
    try {
      await persist(next);
    } catch (error) {
      if (next && !disposed) caption?.set(null);
      throw error;
    }
    assertActive();
    if (next && !caption?.isAvailable()) throw new Error('桌面歌词窗口不可用');
    const previous = enabled;
    if (apply(next)) notify(previous);
  }

  function enqueue(task: () => Promise<void>): Promise<void> {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  return {
    isAvailable: () => !disposed && caption !== null && caption.isAvailable(),
    getEnabled: () => enabled,
    getState: state,
    setEnabled(next) {
      if (typeof next !== 'boolean')
        return Promise.reject(new Error('桌面歌词开关必须是布尔值'));
      return enqueue(() => applyChange(next));
    },
    toggle() {
      return enqueue(async () => {
        await applyChange(!enabled);
      });
    },
    onEnabledChange(callback) {
      assertActive();
      enabledListeners.add(callback);
      return () => enabledListeners.delete(callback);
    },
    onStateChange(callback) {
      assertActive();
      stateListeners.add(callback);
      return () => stateListeners.delete(callback);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      apply(false);
      stopCaptionErrors?.();
      stateListeners.clear();
      enabledListeners.clear();
    },
  };
}
