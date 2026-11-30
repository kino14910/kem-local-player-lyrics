<script lang="ts">
  import { count, decrement, increment } from './example-store.ts'
  import { pluginId, settingKey } from './manifest.ts'
  import { readSetting } from './sdk/settings.ts'
  import type { RuntimeSnapshot } from './shared/protocol.ts'
  import Icon from './Icon.svelte'

  let { snapshot }: { snapshot: RuntimeSnapshot | null } = $props()

  let step = $derived(readSetting(snapshot, pluginId, settingKey('step'), 1))
</script>

<div class="footer">
  <span class="label">计数 <b>{$count}</b></span>
  <span class="host">Host r{snapshot?.revision ?? '—'}</span>
  <div class="actions">
    <button type="button" aria-label="减少" title="减 {step}" onclick={() => decrement(step)}>
      <Icon name="minus" size={16} />
    </button>
    <button type="button" aria-label="增加" title="加 {step}" onclick={() => increment(step)}>
      <Icon name="plus" size={16} />
    </button>
  </div>
</div>

<style>
  .footer {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    width: 100%;
    min-width: 0;
  }

  .label {
    font-size: 0.85rem;
    white-space: nowrap;
  }

  .host {
    flex: 1;
    min-width: 0;
    color: var(--muted);
    font: 0.75rem/1.4 monospace;
    text-align: center;
  }

  .actions {
    display: flex;
    flex: none;
    gap: 0.35rem;
  }

  button {
    display: grid;
    place-items: center;
    width: 1.9rem;
    height: 1.9rem;
    border: 1px solid var(--line);
    border-radius: 0.4rem;
    background: transparent;
    color: inherit;
    cursor: pointer;
  }

  button:hover {
    background: light-dark(var(--color-surface-100), var(--color-surface-800));
  }

  button:focus-visible {
    outline: 2px solid var(--color-primary-400);
    outline-offset: 2px;
  }
</style>
