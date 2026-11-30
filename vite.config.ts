import { svelte } from '@sveltejs/vite-plugin-svelte'
import { defineConfig, type Plugin } from 'vite'

const sharedModules = new Set([
  'svelte',
  'svelte/internal/client',
  'svelte/internal/disclose-version',
  'svelte/store',
  'svelte/reactivity',
])

/** Guards the publish contract KEM relies on: one ESM entry, relative chunks only. */
function checkClientOutput(): Plugin {
  return {
    name: 'kem-client-output',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const entry = bundle['client.js']
        if (entry?.type !== 'chunk' || !entry.isEntry || !entry.exports.includes('default'))
          this.error('Expected client.js to be an ESM entry with a default export.')
        if (!entry.imports.some((id) => bundle[id]?.type === 'chunk'))
          this.error('Expected client.js to import a separate client chunk.')

        for (const file of Object.values(bundle)) {
          if (file.type !== 'chunk' || !file.fileName.endsWith('.js') || (file.isEntry && file !== entry))
            this.error(`Unexpected client output: ${file.fileName}`)
          for (const id of [...file.imports, ...file.dynamicImports])
            if (!Object.hasOwn(bundle, id) && !sharedModules.has(id))
              this.error(`Unsupported KEM client import ${JSON.stringify(id)} in ${file.fileName}.`)
          const bytes = new TextEncoder().encode(file.code).byteLength
          if (bytes > 4 * 1024 * 1024)
            this.error(`${file.fileName} exceeds the 4 MiB client file limit (${bytes} bytes).`)
        }
      },
    },
  }
}

export default defineConfig({
  publicDir: false,
  plugins: [
    svelte({ compilerOptions: { runes: true, css: 'injected' } }),
    checkClientOutput(),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    lib: {
      entry: 'src/client.ts',
      formats: ['es'],
      fileName: () => 'client.js',
    },
    rolldownOptions: {
      // The renderer resolves these through its import map; everything else is bundled.
      external: (id) => sharedModules.has(id),
      output: {
        chunkFileNames: 'chunks/[name]-[hash].js',
        codeSplitting: {
          // The page, the footer and the desktop menu must share one live store.
          groups: [{ name: 'example-state', test: /[\\/]src[\\/]example-store\.ts$/ }],
        },
      },
    },
  },
})
