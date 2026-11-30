import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdir, readFile } from 'node:fs/promises'
import { parseSync } from 'vite'
import manifest from '../package.json' with { type: 'json' }

const sharedModules = new Set([
  'svelte',
  'svelte/internal/client',
  'svelte/internal/disclose-version',
  'svelte/store',
  'svelte/reactivity',
])
const root = new URL(`../${manifest.kem.client.root}/`, import.meta.url)
const entry = new URL(manifest.kem.client.entry, root)

async function listClientFiles(dir) {
  const files = []
  for (const child of await readdir(dir, { withFileTypes: true })) {
    if (child.isDirectory()) {
      files.push(...await listClientFiles(new URL(child.name + '/', dir)))
    } else {
      assert.ok(child.isFile() && child.name.endsWith('.js'), `Unexpected client file: ${child.name}`)
      files.push(new URL(child.name, dir).href)
    }
  }
  return files
}

test('declares a valid market category and searchable tags', () => {
  const categories = new Set([
    'media', 'productivity', 'development', 'system', 'network',
    'customization', 'integration', 'game', 'other',
  ])
  assert.ok(categories.has(manifest.kem.category), `Invalid category: ${manifest.kem.category}`)
  assert.ok(Array.isArray(manifest.kem.tags) && manifest.kem.tags.length > 0)
  assert.ok(manifest.kem.tags.length <= 20)
  for (const tag of manifest.kem.tags) {
    assert.ok(tag.length <= 32, `Tag too long: ${tag}`)
    assert.match(tag, /^[a-z0-9]+(?:-[a-z0-9]+)*$/, `Invalid tag: ${tag}`)
  }
})

test('declares a native ESM client package with namespaced settings', async () => {
  assert.equal(manifest.type, 'module')
  assert.equal(manifest.kem.apiVersion, 1)
  assert.equal(manifest.kem.client.root, './dist')
  assert.equal(manifest.kem.client.entry, './client.js')
  assert.equal(manifest.kem.host, './host.mjs')
  assert.deepEqual(manifest.files, ['dist/', 'host.mjs'])
  assert.match(manifest.kem.id, /^[a-z][a-z0-9-]{0,63}$/)

  for (const [key, definition] of Object.entries(manifest.kem.configuration ?? {})) {
    assert.ok(key.startsWith(`${manifest.kem.id}.`), `Setting ${key} is outside the plugin namespace`)
    assert.ok(['string', 'number', 'boolean'].includes(definition.type))
  }

  const host = await import(new URL('../host.mjs', import.meta.url).href)
  assert.equal(typeof host.default, 'function')
})

test('ships a reachable ESM graph with only shared bare imports', async () => {
  const files = new Set(await listClientFiles(root))
  const visited = new Set()
  const bare = new Set()

  async function visit(url) {
    if (visited.has(url.href)) return
    assert.ok(files.has(url.href), `Module is missing from the client publish root: ${url.href}`)
    visited.add(url.href)
    const code = await readFile(url, 'utf8')
    const { module, errors } = parseSync(url.pathname, code)
    assert.deepEqual(errors, [])
    assert.equal(module.hasModuleSyntax, true)
    assert.doesNotMatch(code, /__KEM_CLIENT_PLUGIN__|\bKEM_PLATFORM\b/)
    const refs = [
      ...module.staticImports.map(({ moduleRequest }) => moduleRequest.value),
      ...module.staticExports.flatMap(({ entries }) =>
        entries.flatMap(({ moduleRequest }) => moduleRequest ? [moduleRequest.value] : [])),
      ...module.dynamicImports.map(({ moduleRequest: { start, end } }) => {
        const { program } = parseSync(url.pathname, code.slice(start, end))
        const [statement] = program.body
        assert.ok(
          statement?.type === 'ExpressionStatement' &&
            statement.expression.type === 'Literal' &&
            typeof statement.expression.value === 'string',
          'Expected a literal dynamic import',
        )
        return statement.expression.value
      }),
    ]
    for (const id of refs) {
      if (id.startsWith('./') || id.startsWith('../')) await visit(new URL(id, url))
      else {
        assert.ok(sharedModules.has(id), `Unsupported client import: ${id}`)
        bare.add(id)
      }
    }
  }

  await visit(entry)
  assert.ok(visited.size > 1, 'Expected the entry to load a separate JS chunk')
  assert.ok(
    [...visited].some((file) => /\/chunks\/example-state-.+\.js$/.test(file)),
    'Expected the shared counter state to ship as its own chunk',
  )
  assert.deepEqual(visited, files, 'Every emitted JS file must be reachable from the entry')
  for (const id of ['svelte/internal/client', 'svelte/internal/disclose-version', 'svelte/store'])
    assert.ok(bare.has(id), `Expected shared external: ${id}`)

  const { default: plugin } = await import(entry.href)
  assert.deepEqual(plugin.inject, ['navRail', 'surfaces'])
  assert.equal(typeof plugin.apply, 'function')
})

test('registers the nav page, footer, service and desktop scope on one fiber', async (t) => {
  const events = []
  let listener
  let nav
  let surface
  let provided
  const effects = []
  const scope = 'scope-example'
  const windowStub = {
    kemDesktop: {
      contributions: {
        open: async () => scope,
        menu: async (key, items) => events.push(['menu', key, items.map(({ id }) => id)]),
        caption: async (key, text) => events.push(['caption', key, text]),
        close: async (key) => events.push(['close', key]),
        onAction: (next) => {
          listener = next
          return () => events.push(['unsubscribe'])
        },
      },
    },
  }
  // Cordis runs an effect immediately and keeps its disposer for fiber unload.
  const ctx = {
    effect(setup) {
      effects.push(setup())
    },
    provide(name, value) {
      provided = { name, value }
    },
    navRail: { add(item) { nav = item } },
    surfaces: { register(name, id, component) { surface = { name, id, component } } },
  }
  async function unload() {
    for (const cleanup of effects.splice(0).reverse()) await cleanup()
  }

  const originalWindow = globalThis.window
  globalThis.window = windowStub
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  })

  const { default: plugin } = await import(entry.href)
  await plugin.apply(ctx)

  assert.deepEqual(Object.keys(nav).sort(), ['icon', 'id', 'label', 'view'])
  assert.equal(nav.id, manifest.kem.id)
  assert.equal(nav.label, manifest.kem.client.label)
  assert.equal(typeof nav.icon, 'function')
  assert.equal(typeof nav.view, 'function')
  assert.deepEqual({ name: surface.name, id: surface.id }, { name: 'footer', id: manifest.kem.id })
  assert.equal(typeof surface.component, 'function')
  assert.equal(provided.name, 'exampleCounter')
  assert.equal(provided.value.apiVersion, 1)
  assert.deepEqual(
    events.filter(([type]) => type === 'menu'),
    [['menu', scope, ['increment', 'decrement', 'reset']]],
  )
  const captions = () =>
    events.filter(([type]) => type === 'caption').map(([, key, text]) => [key, text])
  assert.deepEqual(captions(), [[scope, `${manifest.kem.client.label} · 0`]])

  const counts = []
  const stop = provided.value.subscribe((value) => counts.push(value))
  listener('unrelated-scope', 'increment')
  listener(scope, 'increment')
  listener(scope, 'decrement')
  listener(scope, 'reset')
  stop()
  assert.deepEqual(counts, [0, 1, 0])
  assert.equal(provided.value.get(), 0)
  // Captions follow the shared store and ignore actions from other scopes.
  assert.deepEqual(captions(), [
    [scope, `${manifest.kem.client.label} · 0`],
    [scope, `${manifest.kem.client.label} · 1`],
    [scope, `${manifest.kem.client.label} · 0`],
  ])

  await unload()
  assert.deepEqual(events.slice(-2), [['unsubscribe'], ['close', scope]])
  listener(scope, 'increment')
  assert.equal(provided.value.get(), 0)

  // A cached ESM instance may be reused for the next activation.
  await plugin.apply(ctx)
  assert.equal(provided.value.get(), 0)
  assert.equal(events.filter(([type]) => type === 'menu').length, 2)
  await unload()
})

test('reads effective settings from the snapshot and persists declared keys', async (t) => {
  const { readSetting, writeSetting } = await import('../src/sdk/settings.ts')
  const key = `${manifest.kem.id}.step`
  const snapshot = (settings) => ({
    bootId: 'boot-a',
    revision: 3,
    plugins: [{ id: manifest.kem.id, settings }],
  })

  assert.equal(readSetting(snapshot({ [key]: 5 }), manifest.kem.id, key, 1), 5)
  assert.equal(readSetting(snapshot({ [key]: 'five' }), manifest.kem.id, key, 1), 1)
  assert.equal(readSetting(snapshot(undefined), manifest.kem.id, key, 1), 1)
  assert.equal(readSetting(snapshot({ [key]: 5 }), 'other-plugin', key, 1), 1)
  assert.equal(readSetting(null, manifest.kem.id, key, 1), 1)

  const writes = []
  const originalWindow = globalThis.window
  globalThis.window = {
    kemDesktop: {
      setPluginSetting: async (name, value) => writes.push([name, value]),
    },
  }
  t.after(() => {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  })
  await writeSetting(key, 5)
  assert.deepEqual(writes, [[key, 5]])
})
