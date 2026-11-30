<script lang="ts">
  import type { LyricsState } from './controller.ts';
  import { getLyricsRuntime } from './runtime.ts';
  import { readLyricsSettings } from './settings.ts';
  import { activeText, NO_FRAME } from './sync.ts';

  let { snapshot }: { snapshot?: unknown } = $props();

  const runtime = getLyricsRuntime();
  let viewState = $state<LyricsState | null>(runtime?.controller.getState() ?? null);

  $effect(() => {
    const controller = runtime?.controller;
    if (!controller) return;
    viewState = controller.getState();
    return controller.subscribe((next) => {
      viewState = next;
    });
  });

  $effect(() => {
    runtime?.controller.updateSettings(readLyricsSettings(snapshot));
  });

  let text = $derived(
    activeText(viewState?.document ?? null, viewState?.frame ?? NO_FRAME),
  );
  let notice = $derived(
    viewState?.status === 'loading'
      ? '歌词加载中…'
      : viewState?.status === 'error'
        ? '歌词加载失败'
        : null,
  );
</script>

<div class="lyric flex items-center justify-center" aria-live="polite" data-state={viewState?.status ?? 'idle'}>
  {#if notice}
    <span class="notice">{notice}</span>
  {:else if text}
    <span class="line">{text}</span>
  {/if}
</div>

<style>
  @reference "tailwindcss";

  .lyric {
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 1.2rem;
    padding: 0.1rem 0.75rem;
    color: light-dark(var(--color-surface-700), var(--color-surface-200));
    font-size: 0.85rem;
    line-height: 1.4;
    text-align: center;
  }

  .line {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .notice {
    color: var(--muted);
    font-size: 0.75rem;
  }
</style>
