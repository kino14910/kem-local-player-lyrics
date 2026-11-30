<script lang="ts">
  import { count, decrement, increment, reset } from './example-store.ts'
  import { pluginId, pluginLabel, settingKey } from './manifest.ts'
  import { readSetting, writeSetting } from './sdk/settings.ts'
  import type { RuntimeSnapshot } from './shared/protocol.ts'
  import Icon from './Icon.svelte'

  let { snapshot }: { snapshot: RuntimeSnapshot | null } = $props()

  const stepKey = settingKey('step')
  const steps = [1, 2, 5, 10]

  let step = $derived(readSetting(snapshot, pluginId, stepKey, 1))

  async function saveStep(value: number) {
    try {
      await writeSetting(stepKey, value)
    } catch (error) {
      console.error('无法保存步长', error)
    }
  }
</script>

<section class="example">
  <header>
    <div class="title">
      <span class="badge" aria-hidden="true"><Icon size={22} /></span>
      <div>
        <p class="eyebrow">KEM CLIENT PLUGIN</p>
        <h1>{pluginLabel}</h1>
      </div>
    </div>
    <span class="host">Host r{snapshot?.revision ?? '—'}</span>
  </header>

  <p class="value" aria-live="polite" aria-atomic="true">{$count}</p>

  <div class="actions">
    <button type="button" onclick={() => decrement(step)}>
      <Icon name="minus" size={18} />
      减 {step}
    </button>
    <button type="button" class="primary" onclick={() => increment(step)}>
      <Icon name="plus" size={18} />
      加 {step}
    </button>
    <button type="button" onclick={reset} disabled={$count === 0}>
      <Icon name="clear" size={18} />
      重置
    </button>
  </div>

  <div class="step" role="group" aria-label="步长">
    <span>步长</span>
    {#each steps as value (value)}
      <button
        type="button"
        class="chip"
        aria-pressed={value === step}
        onclick={() => saveStep(value)}
      >
        {value}
      </button>
    {/each}
    <small>写入 settings.json，生效值随下一份 Host 快照下发</small>
  </div>
</section>

<style>
  .example {
    display: grid;
    gap: 1.25rem;
    max-width: 34rem;
  }

  header,
  .title {
    display: flex;
    align-items: center;
    gap: 0.75rem;
  }

  header {
    justify-content: space-between;
  }

  .badge {
    display: grid;
    flex: none;
    place-items: center;
    width: 2.6rem;
    height: 2.6rem;
    border-radius: 0.7rem;
    background: var(--color-primary-500);
    color: var(--color-primary-contrast-500);
  }

  h1 {
    margin: 0;
    font-size: 1.55rem;
    line-height: 1.2;
  }

  .eyebrow {
    margin: 0 0 0.15rem;
    color: var(--accent);
    font: 600 0.68rem/1.4 monospace;
    letter-spacing: 0.12em;
  }

  .host {
    color: var(--muted);
    font: 0.75rem/1.4 monospace;
    white-space: nowrap;
  }

  .value {
    margin: 0;
    padding: 1.5rem;
    border: 1px solid var(--line);
    border-radius: 0.8rem;
    background: light-dark(var(--color-surface-100), var(--color-surface-800));
    color: light-dark(var(--color-surface-950), var(--color-surface-50));
    font-size: 3rem;
    font-variant-numeric: tabular-nums;
    font-weight: 700;
    text-align: center;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    border: 1px solid var(--line);
    border-radius: 0.5rem;
    padding: 0.5rem 0.85rem;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  button.primary {
    border-color: var(--color-primary-500);
    background: var(--color-primary-500);
    color: var(--color-primary-contrast-500);
  }

  button:disabled {
    cursor: default;
    opacity: 0.5;
  }

  button:focus-visible {
    outline: 2px solid var(--color-primary-400);
    outline-offset: 2px;
  }

  .step {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.4rem;
    color: var(--muted);
    font-size: 0.85rem;
  }

  .chip {
    justify-content: center;
    min-width: 1.9rem;
    padding: 0.2rem 0.5rem;
    color: inherit;
    font-size: 0.8rem;
  }

  .chip[aria-pressed='true'] {
    border-color: var(--color-primary-500);
    color: light-dark(var(--color-primary-700), var(--color-primary-300));
    font-weight: 650;
  }

  .step small {
    flex-basis: 100%;
    font-size: 0.75rem;
  }
</style>
