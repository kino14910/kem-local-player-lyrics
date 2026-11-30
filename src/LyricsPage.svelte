<script lang="ts">
  import type { LyricsState } from './controller.ts';
  import { getLyricsRuntime } from './runtime.ts';
  import { readLyricsSettings } from './settings.ts';

  let { snapshot }: { snapshot?: unknown } = $props();

  const runtime = getLyricsRuntime();
  let viewState = $state<LyricsState | null>(runtime?.controller.getState() ?? null);
  let list = $state<HTMLElement | null>(null);

  $effect(() => {
    const controller = runtime?.controller;
    if (!controller) return;
    viewState = controller.getState();
    return controller.subscribe((next) => {
      viewState = next;
    });
  });

  // KEM deliveries settings through contribution props; apply them whenever the
  // snapshot changes (including the first render).
  $effect(() => {
    runtime?.controller.updateSettings(readLyricsSettings(snapshot));
  });

  let doc = $derived(viewState?.document ?? null);
  let timed = $derived(doc?.timed === true);
  let activeIndex = $derived(viewState?.frame.index ?? -1);
  let activeWord = $derived(viewState?.frame.wordIndex ?? -1);

  $effect(() => {
    const index = activeIndex;
    if (!timed || index < 0) return;
    const active = list?.querySelector<HTMLElement>('[data-active="true"]');
    active?.scrollIntoView({
      block: 'center',
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  });

  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    );
  }

  function select(index: number) {
    if (!timed) return;
    void runtime?.controller.seekToLine(index).catch(() => {});
  }

  function retry() {
    void runtime?.controller.reload();
  }
</script>

<div class="page flex min-h-0 flex-col">
  <header class="header">
    <div class="meta">
      <h1>{viewState?.track?.title ?? '歌词'}</h1>
      <p>
        {#if viewState?.track}
          {viewState.track.artist}{viewState.track.album ? ` · ${viewState.track.album}` : ''}
        {:else}
          未在播放
        {/if}
      </p>
    </div>
    {#if doc?.sourceId}
      <span class="source" title="歌词来源">{doc.sourceId}</span>
    {/if}
  </header>

  <div class="body" bind:this={list}>
    {#if !viewState || viewState.status === 'idle'}
      <p class="hint">播放一首歌即可显示歌词。</p>
    {:else if viewState.status === 'loading'}
      <p class="hint">正在加载歌词…</p>
    {:else if viewState.status === 'empty'}
      <p class="hint">这首歌没有可用歌词。</p>
    {:else if viewState.status === 'error'}
      <div class="hint">
        <p>歌词加载失败：{viewState.error}</p>
        <button type="button" class="action" onclick={retry}>重试</button>
      </div>
    {:else if doc && !doc.lines.length}
      <p class="hint">歌词文件是空的。</p>
    {:else if doc}
      <ol class="lines" class:untimed={!timed}>
        {#each doc.lines as line, index (index)}
          <li>
            <button
              type="button"
              class="line"
              class:active={index === activeIndex}
              data-active={index === activeIndex}
              disabled={!timed}
              onclick={() => select(index)}
            >
              {#if index === activeIndex && line.words?.length && activeWord >= 0}
                {#each line.words as word, wordIndex (wordIndex)}
                  <span class:word-active={wordIndex === activeWord}>{word.text}</span>
                  {wordIndex < line.words.length - 1 ? ' ' : ''}
                {/each}
              {:else}
                {line.text || '♪'}
              {/if}
            </button>
          </li>
        {/each}
      </ol>
    {/if}
  </div>

  <footer class="footer">
    <span>偏移 {viewState?.settings.offsetSeconds ?? 0}s</span>
    <span>桌面歌词：{viewState?.settings.desktopCaption ? '开' : '关'}</span>
    <span>在 KEM 插件设置中调整</span>
  </footer>
</div>

<style>
  /* Utilities are compiled into this component's scoped stylesheet; no global
     Tailwind preflight is injected into KEM or other plugins. */
  @reference "tailwindcss";

  .page {
    display: flex;
    flex: 1 1 auto;
    flex-direction: column;
    min-height: 0;
    gap: 0.75rem;
    padding: 1.25rem 1.5rem 0.75rem;
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
  }

  .header {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 1rem;
    min-width: 0;
  }

  .meta {
    min-width: 0;
  }

  .meta h1 {
    margin: 0;
    overflow: hidden;
    font-size: 1.05rem;
    font-weight: 650;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .meta p {
    margin: 0.15rem 0 0;
    color: var(--muted);
    font-size: 0.75rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .source {
    flex: none;
    padding: 0.15rem 0.45rem;
    border: 1px solid light-dark(rgb(0 0 0 / 0.08), rgb(255 255 255 / 0.12));
    border-radius: 999px;
    color: var(--muted);
    font-size: 0.68rem;
  }

  .body {
    flex: 1 1 0;
    min-height: 0;
    overflow-y: auto;
    scrollbar-gutter: stable both-edges;
    mask-image: linear-gradient(to bottom, transparent, black 12%, black 88%, transparent);
  }

  .lines {
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
    margin: 0;
    padding: 12vh 0;
    list-style: none;
  }

  .line {
    display: block;
    width: 100%;
    padding: 0.35rem 0.5rem;
    border: 0;
    border-radius: 0.45rem;
    background: none;
    color: light-dark(rgb(0 0 0 / 0.45), rgb(255 255 255 / 0.45));
    font: inherit;
    font-size: 0.95rem;
    line-height: 1.5;
    text-align: left;
    transition:
      color 160ms ease,
      transform 160ms ease;
    cursor: pointer;
  }

  .line:disabled {
    cursor: default;
  }

  .line:not(:disabled):hover {
    color: light-dark(var(--color-surface-800), var(--color-surface-200));
    background: light-dark(rgb(0 0 0 / 0.04), rgb(255 255 255 / 0.05));
  }

  .line.active {
    color: var(--color-primary-500);
    font-weight: 650;
    transform: translateX(0.15rem);
  }

  .word-active {
    color: var(--color-primary-400);
    text-shadow: 0 0 12px color-mix(in srgb, var(--color-primary-500) 55%, transparent);
  }

  .untimed .line {
    color: light-dark(rgb(0 0 0 / 0.62), rgb(255 255 255 / 0.62));
    cursor: default;
  }

  .hint {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.6rem;
    margin: 2rem 0;
    color: var(--muted);
    font-size: 0.85rem;
  }

  .hint p {
    margin: 0;
  }

  .action {
    padding: 0.3rem 0.8rem;
    border: 1px solid light-dark(rgb(0 0 0 / 0.12), rgb(255 255 255 / 0.16));
    border-radius: 999px;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .footer {
    display: flex;
    flex-wrap: wrap;
    gap: 0.35rem 1rem;
    padding-top: 0.5rem;
    border-top: 1px solid light-dark(rgb(0 0 0 / 0.06), rgb(255 255 255 / 0.08));
    color: var(--muted);
    font-size: 0.68rem;
  }

  @media (prefers-reduced-motion: reduce) {
    .line {
      transition: none;
    }
  }
</style>
