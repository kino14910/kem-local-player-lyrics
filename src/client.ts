import type { Component } from 'svelte'
import ExampleFooter from './ExampleFooter.svelte'
import ExamplePage from './ExamplePage.svelte'
import Icon from './Icon.svelte'
import { count, decrement, increment, readCount, reset } from './example-store.ts'
import { pluginId, pluginLabel } from './manifest.ts'
import { useDesktop, type DesktopContext } from './sdk/desktop.ts'
import type { RuntimeSnapshot } from './shared/protocol.ts'

/** Every page, footer and sidebar contribution receives the Host snapshot. */
type Contribution = Component<{ snapshot: RuntimeSnapshot | null }>

interface ClientContext extends DesktopContext {
  provide(name: string, value: unknown): unknown
  navRail: {
    add(item: {
      id: string
      label: string
      icon?: Component
      placement?: 'main' | 'footer'
      panelId?: string
      view?: Contribution
    }): () => Promise<void>
  }
  surfaces: {
    register(name: 'footer' | 'sidebar', id: string, component: Contribution): () => Promise<void>
  }
}

export default {
  inject: ['navRail', 'surfaces'],
  async apply(ctx: ClientContext) {
    ctx.navRail.add({ id: pluginId, label: pluginLabel, icon: Icon, view: ExamplePage })
    ctx.surfaces.register('footer', pluginId, ExampleFooter)

    // Other client plugins can inject `exampleCounter` and subscribe.
    ctx.provide('exampleCounter', {
      apiVersion: 1,
      get: readCount,
      subscribe: (listener: (value: number) => void) => count.subscribe(listener),
    })

    // A cached ESM module instance is reused, so state must not outlive the Fiber.
    ctx.effect(() => () => reset())

    const desktop = await useDesktop(ctx, (action) => {
      if (action === 'increment') increment()
      if (action === 'decrement') decrement()
      if (action === 'reset') reset()
    })
    await desktop.menu([
      { id: 'increment', label: '加一' },
      { id: 'decrement', label: '减一' },
      { id: 'reset', label: '重置' },
    ])

    const updateCaption = () => {
      // The desktop scope may close while a caption update is in flight.
      void desktop.caption(`${pluginLabel} · ${readCount()}`).catch(() => {})
    }
    const unsubscribe = count.subscribe(updateCaption)
    ctx.effect(() => () => unsubscribe())
  },
}
