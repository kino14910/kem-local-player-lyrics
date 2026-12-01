import type { CaptionAction, CaptionContent, DesktopApi } from '@kem/client-api';

export type CaptionValue = string | CaptionContent;

export interface CaptionSink {
  set(content: CaptionValue | null): void;
  write(content: CaptionValue | null): Promise<void>;
  close(): Promise<void>;
  isAvailable(): boolean;
  onError(listener: (error: unknown) => void): () => void;
  /** Preferences chosen from the overlay controls; close requests arrive here too. */
  onAction(listener: (action: CaptionAction) => void): () => void;
}

// This is the native caption bridge's UTF-16 limit. Keep the actual lyric in
// the controller intact and avoid cutting a surrogate pair in the overlay.
const MAX_CAPTION_LENGTH = 2048;

export function openDesktopCaption(desktop: Pick<DesktopApi, 'openCaption'>): CaptionSink {
  let closed = false;
  let failure: unknown;
  let pending: CaptionValue | null | undefined;
  let flushing: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let stopActions: (() => void) | undefined;
  const listeners = new Set<(error: unknown) => void>();
  const actionListeners = new Set<(action: CaptionAction) => void>();

  const opening = Promise.resolve().then(() => {
    if (closed) return null;
    return desktop.openCaption();
  }).catch((error: unknown) => {
    fail(error);
    return null;
  });
  void opening.then((caption) => {
    if (!caption || closed || failure !== undefined) return;
    // Older hosts may expose a handle without the action channel.
    stopActions = caption.onAction?.((action) => {
      if (closed || failure !== undefined) return;
      for (const listener of [...actionListeners]) {
        try {
          listener(action);
        } catch (error) {
          console.error(error);
        }
      }
    });
  });

  function closeNative() {
    closing ??= opening.then((caption) => caption?.close());
    return closing;
  }

  function fail(error: unknown) {
    if (closed || failure !== undefined) return;
    failure = error ?? new Error('桌面歌词窗口不可用');
    pending = undefined;
    stopActions?.();
    stopActions = undefined;
    actionListeners.clear();
    for (const listener of [...listeners]) {
      try {
        listener(failure);
      } catch (cause) {
        console.error(cause);
      }
    }
    void closeNative().catch(() => {});
  }

  function assertAvailable() {
    if (closed) throw new Error('桌面歌词窗口已卸载');
    if (failure !== undefined) throw failure;
  }

  function flush() {
    flushing ??= (async () => {
      const caption = await opening;
      while (!closed && caption && failure === undefined && pending !== undefined) {
        const text = pending;
        pending = undefined;
        try {
          await caption.set(text);
        } catch (error) {
          fail(error);
        }
      }
    })().finally(() => {
      flushing = undefined;
      if (!closed && failure === undefined && pending !== undefined) flush();
    });
    return flushing;
  }

  function clipText(text: string) {
    return text.length > MAX_CAPTION_LENGTH
      ? text.slice(0, MAX_CAPTION_LENGTH).replace(/[\uD800-\uDBFF]$/, '')
      : text;
  }

  function clipContent(content: CaptionValue | null): CaptionValue | null {
    if (content === null) return null;
    if (typeof content === 'string') return clipText(content);
    const lines = content.lines.map((line) => ({
      ...line,
      text: clipText(line.text),
    })) as CaptionContent['lines'];
    return { ...content, lines };
  }

  async function write(content: CaptionValue | null) {
    assertAvailable();
    pending = clipContent(content);
    do {
      await flush();
      assertAvailable();
    } while (flushing);
  }

  return {
    set(content) {
      if (!closed && failure === undefined) void write(content).catch(() => {});
    },
    write,
    close() {
      closed = true;
      pending = undefined;
      stopActions?.();
      stopActions = undefined;
      actionListeners.clear();
      listeners.clear();
      return closeNative();
    },
    isAvailable: () => !closed && failure === undefined,
    onError(listener) {
      listeners.add(listener);
      if (failure !== undefined) listener(failure);
      return () => listeners.delete(listener);
    },
    onAction(listener) {
      actionListeners.add(listener);
      return () => actionListeners.delete(listener);
    },
  };
}
